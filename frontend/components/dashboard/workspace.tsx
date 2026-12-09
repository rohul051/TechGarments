"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, getDoc, getDocs, onSnapshot, query, setDoc, updateDoc, where } from "firebase/firestore";
import {
  markWorkspaceNotificationsRead,
  notifyFactoriesOfProductionRequest,
  notifyWorkspaceUser,
  subscribeToLocalWorkspaceNotifications,
  subscribeToWorkspaceNotifications,
  type WorkspaceNotification,
} from "@/lib/workspaceNotifications";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bell,
  Bookmark,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  Factory,
  FileCheck2,
  FileText,
  Filter,
  Gauge,
  Heart,
  ImagePlus,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Package,
  Plus,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Shirt,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { ensureFirebaseAccountSession, findAccount, getRegisteredAccounts, waitForFirebaseUser } from "@/lib/auth";
import { formatGarmentDate } from "@/lib/adminSettings";
import { compressCoverImage, loadBuyerSavedFactories, persistBuyerSavedFactories } from "@/lib/buyerSettings";
import {
  CERTIFICATE_TYPE_OPTIONS,
  deleteVerificationCertificate,
  evaluateCertificateStatus,
  formatCertificateFileSize,
  getCertificateDisplayName,
  loadVerificationCertificates,
  readCertificateFileAsDataUrl,
  saveVerificationCertificate,
  subscribeVerificationCertificates,
  type CertificateReviewStatus,
  type CertificateType,
  type VerificationCertificateRecord,
} from "@/lib/verificationCertificates";
import { auth, db } from "@/lib/firebase";
import type { BuyerProfileDetails, BuyerTheme, FactoryProfileDetails } from "@/types/user";
import { BuyerSettingsPage } from "./BuyerSettingsPage";
import { FactorySettingsPage } from "./FactorySettingsPage";

export type DashboardRole = "buyer" | "factory";

type NavItem = { label: string; icon: LucideIcon };
type BuyerRequestRow = {
  id: string;
  product: string;
  quantity: string;
  deadline: string;
  status: string;
  tone: string;
  responseCount?: number;
  ownerId?: string;
  ownerEmail?: string;
  createdAt?: string;
  category?: string;
  buyerName?: string;
  location?: string;
  fabric?: string;
  process?: string | string[];
  budget?: string;
  quality?: string;
  instructions?: string;
  referenceFiles?: File[];
  isOnline?: boolean;
};
type RequestSubmissionResult = {
  shared: boolean;
  message: string;
};
type StoredQuote = {
  id: string;
  requestId: string;
  buyerId: string;
  buyerEmail: string;
  buyerName: string;
  factoryId: string;
  factoryEmail: string;
  factoryName: string;
  factoryLocation: string;
  product: string;
  quantity: string;
  pricePerUnit: number;
  currency: string;
  leadTime: string;
  terms: string;
  status: "PENDING";
  createdAt: string;
  category?: string;
  targetDeliveryDate?: string;
  isOnline?: boolean;
};
type DashboardOrder = {
  id: string;
  quoteId: string;
  requestId: string;
  buyerId: string;
  buyerEmail: string;
  buyerName: string;
  factoryId: string;
  factoryEmail: string;
  factoryName: string;
  product: string;
  productType: string;
  quantity: string;
  targetDeliveryDate: string;
  pricePerUnit: number;
  currency: string;
  terms: string;
  status: "PENDING_FACTORY_CONFIRMATION" | "CONFIRMED" | "CANCELLED";
  productionStage?: string;
  productionProgress?: number;
  productionNotes?: string;
  createdAt: string;
  updatedAt: string;
  isOnline?: boolean;
};

type ProductionLineOverride = {
  stage: string;
  progress: number;
  note?: string;
};

const PRODUCTION_OVERRIDES_STORAGE_KEY = "techgarments_factory_production_overrides";
const ORDERS_SYNC_STORAGE_KEY = "techgarments_orders_sync";

const PRODUCTION_STAGES = [
  "Pre-production scheduling",
  "Cutting & preparation",
  "Sewing in progress",
  "Quality inspection",
  "Packing & final dispatch",
  "Ready to ship",
  "Completed",
] as const;

const DEFAULT_FLOOR_STAGES = [
  "Cutting & preparation",
  "Sewing in progress",
  "Quality inspection",
  "Packing & final dispatch",
] as const;

function loadProductionLineOverrides(): Record<string, ProductionLineOverride> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(PRODUCTION_OVERRIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, ProductionLineOverride>)
      : {};
  } catch {
    return {};
  }
}

function saveProductionLineOverrides(next: Record<string, ProductionLineOverride>) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PRODUCTION_OVERRIDES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function deriveProductionStatus(stage: string, progress: number, baseStatus: string): string {
  if (stage === "Completed" || progress >= 100) return "Completed";
  if (stage === "Ready to ship" || progress >= 95) return "Ready to ship";
  if (baseStatus === "Awaiting confirmation" && progress <= 10) return baseStatus;
  return "In production";
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function getOrderProductionSnapshot(
  order: DashboardOrder,
  overrides: Record<string, ProductionLineOverride> = {},
  fallbackStageIndex = 0,
): {
  stage: string;
  progress: number;
  statusLabel: string;
  tone: string;
  note?: string;
} {
  const defaultStage =
    order.status === "CONFIRMED"
      ? DEFAULT_FLOOR_STAGES[fallbackStageIndex % DEFAULT_FLOOR_STAGES.length]
      : order.status === "CANCELLED"
        ? "Order cancelled"
        : "Pre-production scheduling";
  const defaultProgress = order.status === "CONFIRMED" ? 35 : 0;

  const override = overrides[order.id];
  const hasExplicitStage = Boolean(order.productionStage?.trim());
  const hasExplicitProgress = typeof order.productionProgress === "number";

  const stage =
    (hasExplicitStage ? order.productionStage?.trim() : undefined) ||
    override?.stage ||
    defaultStage;
  const progress = hasExplicitProgress
    ? Math.max(0, Math.min(100, Math.round(order.productionProgress as number)))
    : typeof override?.progress === "number"
      ? Math.max(0, Math.min(100, Math.round(override.progress)))
      : defaultProgress;
  const note = order.productionNotes?.trim() || override?.note;

  if (order.status === "CANCELLED") {
    return { stage: "Order cancelled", progress: 0, statusLabel: "Cancelled", tone: "amber", note };
  }
  if (stage === "Completed" || progress >= 100) {
    return { stage, progress: 100, statusLabel: "Completed", tone: "teal", note };
  }
  if (stage === "Ready to ship" || progress >= 95) {
    return { stage, progress, statusLabel: "Ready to ship", tone: "teal", note };
  }
  if (hasExplicitStage || hasExplicitProgress || Boolean(override)) {
    if (
      order.status === "PENDING_FACTORY_CONFIRMATION" &&
      progress <= 10 &&
      stage === "Pre-production scheduling"
    ) {
      return { stage, progress, statusLabel: "Awaiting factory confirmation", tone: "amber", note };
    }
    return { stage, progress, statusLabel: "In production", tone: "blue", note };
  }
  if (order.status === "CONFIRMED") {
    return { stage, progress, statusLabel: "Confirmed", tone: "teal", note };
  }
  return { stage, progress, statusLabel: "Awaiting factory confirmation", tone: "amber", note };
}
type BuyerQuoteView = {
  id: string;
  factory: string;
  location: string;
  product: string;
  price: string;
  delivery: string;
  status: string;
  tone: string;
  quote?: StoredQuote;
};
type FactoryCard = {
  id: string;
  uid?: string;
  email: string;
  name: string;
  city: string;
  country: string;
  monthlyCapacity: number | null;
  processes: string[];
  products: string[];
  image: string;
  website: string;
  verified: boolean;
};

type BuyerPartner = {
  id: string;
  uid?: string;
  email: string;
  name: string;
  buyerType?: string;
  country?: string;
};

type ChatPartnerTarget = {
  id?: string;
  name: string;
  partnerId?: string;
  partnerEmail?: string;
  partnerLocation?: string;
  subject?: string;
};

type StoredChatMessage = {
  id: string;
  conversationKey: string;
  buyerId: string;
  buyerEmail: string;
  buyerName: string;
  factoryId: string;
  factoryEmail: string;
  factoryName: string;
  factoryLocation?: string;
  senderRole: DashboardRole;
  senderId: string;
  senderEmail: string;
  senderName: string;
  text: string;
  createdAt: string;
  isOnline?: boolean;
};

type FactoryOpportunity = {
  id: string;
  buyer: string;
  buyerId?: string;
  buyerEmail?: string;
  isOnline?: boolean;
  product: string;
  quantity: string;
  deadline: string;
  location: string;
  category?: string;
  fabric?: string;
  processes?: string[];
  budget?: string;
  quality?: string;
  instructions?: string;
  referenceFileNames?: string[];
  referenceFiles?: File[];
  match?: number;
  createdAt?: string;
};

type FactoryDirectoryRecord = {
  id?: unknown;
  email?: unknown;
  fullName?: unknown;
  companyName?: unknown;
  city?: unknown;
  country?: unknown;
  monthlyCapacity?: unknown;
  processes?: unknown;
  products?: unknown;
  website?: unknown;
  coverPhotoURL?: unknown;
  verified?: unknown;
};

const genericFactoryImage = "https://images.unsplash.com/photo-1558618666-fcd25c85cd64?auto=format&fit=crop&w=900&q=80";

function getText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.trim().length > 0))]
    : [];
}

function getRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function toFactoryCard(profile: FactoryDirectoryRecord, documentId: string): FactoryCard {
  const parsedCapacity = Number(profile.monthlyCapacity);
  const email = getText(profile.email).toLowerCase();
  const uid = getText(profile.id) || (documentId.startsWith("local:") ? "" : documentId);
  return {
    id: email ? `factory:${email}` : uid || documentId,
    uid,
    email,
    name: getText(profile.companyName) || getText(profile.fullName) || "Factory name not provided",
    city: getText(profile.city),
    country: getText(profile.country),
    monthlyCapacity: Number.isFinite(parsedCapacity) && parsedCapacity > 0 ? parsedCapacity : null,
    processes: getStringList(profile.processes),
    products: getStringList(profile.products),
    image: getText(profile.coverPhotoURL) || genericFactoryImage,
    website: getText(profile.website),
    verified: profile.verified === true,
  };
}

function getLocalFactoryCards(): FactoryCard[] {
  const factories = new Map<string, FactoryCard>();
  for (const account of Object.values(getRegisteredAccounts())) {
    if (account.role !== "FACTORY") continue;
    const card = toFactoryCard(account, `local:${account.email.toLowerCase()}`);
    factories.set(card.email || card.id, card);
  }
  return [...factories.values()];
}

function mergeFactoryCards(remoteFactories: FactoryCard[], localFactories: FactoryCard[]): FactoryCard[] {
  const factories = new Map<string, FactoryCard>();
  for (const factory of remoteFactories) {
    factories.set(factory.email || factory.id, factory);
  }
  for (const factory of localFactories) {
    const key = factory.email || factory.id;
    const remoteFactory = factories.get(key);
    factories.set(key, remoteFactory
      ? {
        ...remoteFactory,
        uid: remoteFactory.uid || factory.uid,
        name: factory.name || remoteFactory.name,
        city: factory.city || remoteFactory.city,
        country: factory.country || remoteFactory.country,
        monthlyCapacity: factory.monthlyCapacity ?? remoteFactory.monthlyCapacity,
        processes: factory.processes.length ? factory.processes : remoteFactory.processes,
        products: factory.products.length ? factory.products : remoteFactory.products,
        image: factory.image !== genericFactoryImage ? factory.image : remoteFactory.image,
        website: factory.website || remoteFactory.website,
      }
      : factory);
  }
  return [...factories.values()];
}

function toBuyerPartner(data: Record<string, unknown>, documentId: string): BuyerPartner | null {
  const email = getText(data.email).toLowerCase();
  const uid = getText(data.id) || (documentId.startsWith("local:") ? "" : documentId);
  const name = getText(data.companyName) || getText(data.fullName);
  if (!name && !email && !uid) return null;
  return {
    id: email ? `buyer:${email}` : uid || documentId,
    uid,
    email,
    name: name || email || "Garment buyer",
    buyerType: getText(data.buyerType),
    country: getText(data.country),
  };
}

function getLocalBuyerPartners(): BuyerPartner[] {
  const buyers = new Map<string, BuyerPartner>();
  for (const account of Object.values(getRegisteredAccounts())) {
    if (account.role !== "BUYER") continue;
    const partner = toBuyerPartner(
      {
        id: account.id,
        email: account.email,
        fullName: account.fullName,
        companyName: account.companyName,
        buyerType: account.buyerType,
        country: account.country,
      },
      `local:${account.email.toLowerCase()}`,
    );
    if (partner) buyers.set(partner.email || partner.id, partner);
  }
  return [...buyers.values()];
}

function mergeBuyerPartners(remoteBuyers: BuyerPartner[], localBuyers: BuyerPartner[]): BuyerPartner[] {
  const buyers = new Map<string, BuyerPartner>();
  for (const buyer of remoteBuyers) {
    buyers.set(buyer.email || buyer.id, buyer);
  }
  for (const buyer of localBuyers) {
    const key = buyer.email || buyer.id;
    const existing = buyers.get(key);
    buyers.set(key, existing
      ? {
        ...existing,
        uid: existing.uid || buyer.uid,
        name: buyer.name || existing.name,
        buyerType: buyer.buyerType || existing.buyerType,
        country: buyer.country || existing.country,
      }
      : buyer);
  }
  return [...buyers.values()];
}

function toFactoryOpportunity(request: BuyerRequestRow): FactoryOpportunity {
  const processes = Array.isArray(request.process)
    ? request.process
    : request.process
      ? [request.process]
      : [];
  return {
    id: request.id,
    buyer: request.buyerName || request.ownerEmail || "Garment buyer",
    buyerId: request.ownerId,
    buyerEmail: request.ownerEmail,
    isOnline: request.isOnline,
    product: request.product,
    quantity: request.quantity,
    deadline: request.deadline,
    location: request.location || "Location not provided",
    category: request.category,
    fabric: request.fabric,
    processes,
    budget: request.budget,
    quality: request.quality,
    instructions: request.instructions,
    referenceFileNames: request.referenceFiles?.map((file) => file.name) || [],
    referenceFiles: request.referenceFiles,
    createdAt: request.createdAt,
  };
}

function toRemoteFactoryOpportunity(data: Record<string, unknown>, documentId: string): FactoryOpportunity | null {
  const product = getText(data.title) || getText(data.productType);
  if (!product) return null;
  const specifications = getRecord(data.specifications);

  const parsedQuantity = Number(data.quantity);
  const quantity = Number.isFinite(parsedQuantity) && parsedQuantity > 0
    ? `${parsedQuantity.toLocaleString()} pcs`
    : "Quantity not provided";
  const date = getText(data.targetDeliveryDate) || getText(data.deadline);
  const parsedDate = new Date(date);
  const deadline = date && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" })
    : date || "Not specified";

  return {
    id: getText(data.requestId) || documentId,
    buyer: getText(data.buyerName) || getText(data.buyerEmail) || "Garment buyer",
    buyerId: getText(data.buyerId),
    buyerEmail: getText(data.buyerEmail),
    isOnline: true,
    product,
    quantity,
    deadline,
    location: getText(data.location) || "Location not provided",
    category: getText(specifications.category) || getText(data.productType),
    fabric: getText(specifications.fabricType),
    processes: getStringList(specifications.processes),
    budget: data.targetPricePerUnit == null ? "" : String(data.targetPricePerUnit),
    quality: getText(specifications.quality),
    instructions: getText(specifications.additionalNotes),
    referenceFileNames: getStringList(specifications.referenceFileNames),
    createdAt: getText(data.createdAt),
  };
}

const buyerNav: NavItem[] = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Find Factories", icon: Search },
  { label: "Post Production Request", icon: Plus },
  { label: "My Requests", icon: ClipboardList },
  { label: "Received Quotations", icon: FileText },
  { label: "My Orders", icon: Package },
  { label: "Messages", icon: MessageSquare },
  { label: "Saved Factories", icon: Bookmark },
  { label: "Company Profile", icon: Building2 },
  { label: "Settings", icon: Settings },
];

const factoryNav: NavItem[] = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Factory Profile", icon: Factory },
  { label: "Capabilities", icon: SlidersHorizontal },
  { label: "Available Capacity", icon: Gauge },
  { label: "Buyer Requests", icon: ClipboardList },
  { label: "Received Orders", icon: Package },
  { label: "My Quotations", icon: FileText },
  { label: "Production", icon: Activity },
  { label: "Messages", icon: MessageSquare },
  { label: "Verification Documents", icon: ShieldCheck },
  { label: "Settings", icon: Settings },
];

type StatCardItem = {
  label: string;
  value: string;
  suffix?: string;
  change: string;
  icon: LucideIcon;
  color: string;
  trend: string;
};

type WorkspaceSearchResult = {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  onSelect: () => void;
};

const WORKSPACE_SEARCH_PAGE_KEYWORDS: Record<string, string> = {
  "Overview": "home dashboard summary stats",
  "Find Factories": "marketplace suppliers manufacturers directory",
  "Post Production Request": "create new rfq brief",
  "My Requests": "rfq production briefs",
  "Received Quotations": "quotes offers pricing compare",
  "My Orders": "orders tracking production status",
  "Messages": "chat inbox conversations partners",
  "Saved Factories": "shortlist bookmarks favorites",
  "Company Profile": "brand identity contact details",
  "Factory Profile": "company cover photo moq capacity",
  "Capabilities": "processes products workers machines lines",
  "Available Capacity": "schedule monthly slots booking",
  "Buyer Requests": "opportunities rfqs leads matching",
  "Received Orders": "confirm orders production delivery",
  "My Quotations": "sent quotes offers pricing",
  "Production": "floor progress lines milestones",
  "Verification Documents": "compliance audit certificates",
  "Settings": "theme dark light account password reset delete",
};

function formatWorkspaceDate(date = new Date()): string {
  return date
    .toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    })
    .toUpperCase();
}

function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function parseOrderUnits(quantityText: string): number {
  const digits = Number(quantityText.replace(/[^\d]/g, ""));
  return Number.isFinite(digits) && digits > 0 ? digits : 0;
}

function formatCompactPcs(value: number): string {
  if (value >= 10_000 && value % 1000 === 0) {
    return `${value / 1000}k`;
  }
  return value.toLocaleString();
}

function computeFactoryCapacityMetrics(
  factoryProfile: FactoryProfileDetails | undefined,
  orders: DashboardOrder[],
) {
  const totalCapacity = factoryProfile?.monthlyCapacity && factoryProfile.monthlyCapacity > 0
    ? factoryProfile.monthlyCapacity
    : 120_000;
  const confirmedOrders = orders.filter((order) => order.status === "CONFIRMED");
  const pendingOrders = orders.filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION");
  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const bookedUnits = confirmedOrders.reduce((sum, order) => sum + parseOrderUnits(order.quantity), 0);
  const availableUnits = Math.max(totalCapacity - bookedUnits, 0);
  const bookedPct = totalCapacity > 0 ? Math.min(100, Math.round((bookedUnits / totalCapacity) * 100)) : 0;
  const availablePct = Math.max(0, 100 - bookedPct);
  return {
    totalCapacity,
    bookedUnits,
    availableUnits,
    bookedPct,
    availablePct,
    confirmedOrders,
    pendingOrders,
    activeOrders,
  };
}

function matchesFactoryCapabilities(
  request: FactoryOpportunity,
  factoryProfile?: FactoryProfileDetails,
): boolean {
  if (!factoryProfile) return false;
  const categoryOrProduct = `${request.category || ""} ${request.product}`.toLowerCase();
  const productMatch = factoryProfile.products.some((item) => categoryOrProduct.includes(item.toLowerCase()));
  const requestProcesses = (request.processes || []).map((item) => item.toLowerCase());
  const processMatch = factoryProfile.processes.some((item) =>
    requestProcesses.includes(item.toLowerCase()),
  );
  return productMatch || processMatch;
}

const requestRows: BuyerRequestRow[] = [
  { id: "RFQ-3481", product: "Organic cotton tees", quantity: "5,000 pcs", deadline: "Dec 18, 2026", status: "Quotations received", tone: "teal", responseCount: 3 },
  { id: "RFQ-3476", product: "Classic pique polos", quantity: "2,400 pcs", deadline: "Dec 29, 2026", status: "In review", tone: "blue", responseCount: 0 },
  { id: "RFQ-3469", product: "Relaxed-fit denim", quantity: "1,800 pcs", deadline: "Jan 08, 2027", status: "Matching", tone: "amber", responseCount: 1 },
  { id: "RFQ-3458", product: "Linen blend shirts", quantity: "3,200 pcs", deadline: "Jan 22, 2027", status: "Quotations received", tone: "teal", responseCount: 5 },
];

const requestDatabaseName = "garmentconnect-production-requests";
const requestStoreName = "requests";

function openRequestDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(requestDatabaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(requestStoreName)) {
        request.result.createObjectStore(requestStoreName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open request storage."));
  });
}

function loadProductionRequests(ownerId: string, ownerEmail: string): Promise<BuyerRequestRow[]> {
  return openRequestDatabase().then((database) => new Promise<BuyerRequestRow[]>((resolve, reject) => {
    const transaction = database.transaction(requestStoreName, "readonly");
    const request = transaction.objectStore(requestStoreName).getAll() as IDBRequest<BuyerRequestRow[]>;
    request.onsuccess = () => {
      database.close();
      resolve(request.result
        .filter((record) =>
          record.ownerId === ownerId || record.ownerEmail?.toLowerCase() === ownerEmail,
        )
        .sort((left, right) => (right.createdAt ?? "").localeCompare(left.createdAt ?? "")));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not load saved requests."));
    };
  }));
}

function loadAllProductionRequests(): Promise<BuyerRequestRow[]> {
  return openRequestDatabase().then((database) => new Promise<BuyerRequestRow[]>((resolve, reject) => {
    const transaction = database.transaction(requestStoreName, "readonly");
    const request = transaction.objectStore(requestStoreName).getAll() as IDBRequest<BuyerRequestRow[]>;
    request.onsuccess = () => {
      database.close();
      resolve(request.result.sort((left, right) =>
        (right.createdAt ?? "").localeCompare(left.createdAt ?? ""),
      ));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not load shared production requests."));
    };
  }));
}

function saveProductionRequest(requestRow: BuyerRequestRow): Promise<void> {
  return openRequestDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(requestStoreName, "readwrite");
    transaction.objectStore(requestStoreName).put(requestRow);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not save the production request."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Saving the production request was cancelled."));
    };
  }));
}

const quoteDatabaseName = "garmentconnect-production-quotes";
const quoteStoreName = "quotes";

function openQuoteDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(quoteDatabaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(quoteStoreName)) {
        request.result.createObjectStore(quoteStoreName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open quotation storage."));
  });
}

function saveStoredQuote(quote: StoredQuote): Promise<void> {
  return openQuoteDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(quoteStoreName, "readwrite");
    transaction.objectStore(quoteStoreName).put(quote);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not save the quotation."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Saving the quotation was cancelled."));
    };
  }));
}

function loadStoredQuotes(
  role: DashboardRole,
  userId: string,
  userEmail: string,
): Promise<StoredQuote[]> {
  return openQuoteDatabase().then((database) => new Promise<StoredQuote[]>((resolve, reject) => {
    const transaction = database.transaction(quoteStoreName, "readonly");
    const request = transaction.objectStore(quoteStoreName).getAll() as IDBRequest<StoredQuote[]>;
    request.onsuccess = () => {
      database.close();
      const email = userEmail.trim().toLowerCase();
      resolve(request.result
        .filter((quote) => role === "buyer"
          ? quote.buyerId === userId || quote.buyerEmail.toLowerCase() === email
          : quote.factoryId === userId || quote.factoryEmail.toLowerCase() === email)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not load saved quotations."));
    };
  }));
}

function notifyQuotesUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("garmentconnect:quotes-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("garmentconnect-production-quotes");
    channel.postMessage("updated");
    channel.close();
  }
}

const orderDatabaseName = "garmentconnect-orders";
const orderStoreName = "orders";

function openOrderDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(orderDatabaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(orderStoreName)) {
        request.result.createObjectStore(orderStoreName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open order storage."));
  });
}

function saveDashboardOrder(order: DashboardOrder): Promise<void> {
  return openOrderDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(orderStoreName, "readwrite");
    transaction.objectStore(orderStoreName).put(order);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not save the order request."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Saving the order request was cancelled."));
    };
  }));
}

function loadDashboardOrders(role: DashboardRole, userId: string, userEmail: string): Promise<DashboardOrder[]> {
  return openOrderDatabase().then((database) => new Promise<DashboardOrder[]>((resolve, reject) => {
    const transaction = database.transaction(orderStoreName, "readonly");
    const request = transaction.objectStore(orderStoreName).getAll() as IDBRequest<DashboardOrder[]>;
    request.onsuccess = () => {
      database.close();
      const email = userEmail.trim().toLowerCase();
      resolve(request.result
        .filter((order) => role === "buyer"
          ? order.buyerId === userId || order.buyerEmail.toLowerCase() === email
          : order.factoryId === userId || order.factoryEmail.toLowerCase() === email)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt)));
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not load saved order requests."));
    };
  }));
}

function mergeDashboardOrders(current: DashboardOrder[], incoming: DashboardOrder[]): DashboardOrder[] {
  const orders = new Map(current.map((order) => [order.id, order]));
  for (const order of incoming) {
    const existing = orders.get(order.id);
    if (!existing) {
      orders.set(order.id, order);
      continue;
    }
    const existingUpdated = existing.updatedAt || "";
    const incomingUpdated = order.updatedAt || "";
    const incomingIsNewer = incomingUpdated.localeCompare(existingUpdated) >= 0;
    const useIncomingStatus =
      order.status === "CONFIRMED" ||
      order.status === "CANCELLED" ||
      incomingIsNewer;
    orders.set(order.id, {
      ...existing,
      ...order,
      isOnline: Boolean(existing.isOnline || order.isOnline),
      status: useIncomingStatus ? order.status : existing.status,
      updatedAt: incomingIsNewer ? incomingUpdated : existingUpdated,
      productionStage: incomingIsNewer
        ? (order.productionStage ?? existing.productionStage)
        : (existing.productionStage ?? order.productionStage),
      productionProgress: incomingIsNewer
        ? (typeof order.productionProgress === "number" ? order.productionProgress : existing.productionProgress)
        : (typeof existing.productionProgress === "number" ? existing.productionProgress : order.productionProgress),
      productionNotes: incomingIsNewer
        ? (order.productionNotes ?? existing.productionNotes)
        : (existing.productionNotes ?? order.productionNotes),
    });
  }
  return [...orders.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

function notifyOrdersUpdated() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ORDERS_SYNC_STORAGE_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new Event("garmentconnect:orders-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("garmentconnect-orders");
    channel.postMessage("updated");
    channel.close();
  }
}

const messageDatabaseName = "garmentconnect-messages";
const messageStoreName = "messages";

function buildConversationKey(
  buyerEmail: string,
  buyerId: string,
  factoryEmail: string,
  factoryId: string,
  fallbackName: string,
): string {
  const buyerToken = buyerEmail.trim().toLowerCase() || buyerId.trim();
  const factoryToken = factoryEmail.trim().toLowerCase() || factoryId.trim();
  if (buyerToken && factoryToken) {
    return `chat:${buyerToken}::${factoryToken}`.replace(/\//g, "_");
  }
  const safeName = fallbackName.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-") || "partner";
  return `demo:${safeName}`;
}

function openMessageDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(messageDatabaseName, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(messageStoreName)) {
        request.result.createObjectStore(messageStoreName, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open message storage."));
  });
}

function saveStoredMessage(chatMessage: StoredChatMessage): Promise<void> {
  return openMessageDatabase().then((database) => new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(messageStoreName, "readwrite");
    transaction.objectStore(messageStoreName).put(chatMessage);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not save the message."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Saving the message was cancelled."));
    };
  }));
}

function loadStoredMessages(
  role: DashboardRole,
  userIds: string[],
  userEmail: string,
): Promise<StoredChatMessage[]> {
  return openMessageDatabase().then((database) => new Promise<StoredChatMessage[]>((resolve, reject) => {
    const transaction = database.transaction(messageStoreName, "readonly");
    const request = transaction.objectStore(messageStoreName).getAll() as IDBRequest<StoredChatMessage[]>;
    request.onsuccess = () => {
      database.close();
      const email = userEmail.trim().toLowerCase();
      const idSet = new Set(userIds.filter(Boolean));
      resolve(
        request.result
          .filter((msg) => {
            if (role === "buyer") {
              return (
                (msg.buyerId && idSet.has(msg.buyerId)) ||
                (email && msg.buyerEmail.toLowerCase() === email) ||
                (msg.senderRole === "buyer" && ((msg.senderId && idSet.has(msg.senderId)) || (email && msg.senderEmail.toLowerCase() === email)))
              );
            }
            return (
              (msg.factoryId && idSet.has(msg.factoryId)) ||
              (email && msg.factoryEmail.toLowerCase() === email) ||
              (msg.senderRole === "factory" && ((msg.senderId && idSet.has(msg.senderId)) || (email && msg.senderEmail.toLowerCase() === email)))
            );
          })
          .sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
      );
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not load saved messages."));
    };
  }));
}

function toStoredChatMessage(data: Record<string, unknown>, documentId: string): StoredChatMessage | null {
  const text = getText(data.text);
  const createdAt = getText(data.createdAt);
  if (!text || !createdAt) return null;

  const rawSenderRole = getText(data.senderRole).toLowerCase();
  const senderRole: DashboardRole = rawSenderRole === "factory" ? "factory" : "buyer";
  const buyerId = getText(data.buyerId);
  const buyerEmail = getText(data.buyerEmail).toLowerCase();
  const buyerName = getText(data.buyerName) || buyerEmail || "Garment buyer";
  const factoryId = getText(data.factoryId);
  const factoryEmail = getText(data.factoryEmail).toLowerCase();
  const factoryName = getText(data.factoryName) || factoryEmail || "Factory";
  const senderId = getText(data.senderId) || (senderRole === "buyer" ? buyerId : factoryId);
  const senderEmail = getText(data.senderEmail).toLowerCase() || (senderRole === "buyer" ? buyerEmail : factoryEmail);
  const senderName = getText(data.senderName) || (senderRole === "buyer" ? buyerName : factoryName);
  const conversationKey =
    getText(data.conversationKey) ||
    getText(data.conversationId) ||
    buildConversationKey(buyerEmail, buyerId, factoryEmail, factoryId, senderRole === "buyer" ? factoryName : buyerName);

  return {
    id: getText(data.id) || documentId,
    conversationKey,
    buyerId,
    buyerEmail,
    buyerName,
    factoryId,
    factoryEmail,
    factoryName,
    factoryLocation: getText(data.factoryLocation),
    senderRole,
    senderId,
    senderEmail,
    senderName,
    text,
    createdAt,
    isOnline: true,
  };
}

function mergeStoredMessages(current: StoredChatMessage[], incoming: StoredChatMessage[]): StoredChatMessage[] {
  const messages = new Map(current.map((msg) => [msg.id, msg]));
  for (const msg of incoming) {
    const existing = messages.get(msg.id);
    messages.set(
      msg.id,
      existing
        ? { ...existing, ...msg, isOnline: Boolean(existing.isOnline || msg.isOnline) }
        : msg,
    );
  }
  return [...messages.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function notifyMessagesUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("garmentconnect:messages-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("garmentconnect-messages");
    channel.postMessage("updated");
    channel.close();
  }
}

function getMessageReadStorageKey(role: DashboardRole, email?: string): string {
  const clean = email?.trim().toLowerCase();
  return clean ? `techgarments_read_messages_${role}_${clean}` : `techgarments_read_messages_${role}`;
}

function loadMessageReadMap(role: DashboardRole, email?: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(getMessageReadStorageKey(role, email));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function persistMessageReadMap(readMap: Record<string, string>, role: DashboardRole, email?: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(getMessageReadStorageKey(role, email), JSON.stringify(readMap));
  } catch (error) {
    console.warn("[Messages] Failed to persist read state:", error);
  }
}

function formatChatTimeLabel(rawIso?: string): string {
  if (!rawIso) return "Now";
  const parsed = new Date(rawIso);
  if (Number.isNaN(parsed.getTime())) return rawIso;
  const now = new Date();
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    return parsed.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

async function shareProductionRequest(
  requestRow: BuyerRequestRow,
  buyerId: string,
): Promise<void> {
  const quantity = Number(requestRow.quantity.replace(/[^\d]/g, ""));
  const processes = Array.isArray(requestRow.process)
    ? requestRow.process
    : requestRow.process
      ? [requestRow.process]
      : [];
  const now = new Date().toISOString();

  await setDoc(doc(db, "orders", requestRow.id), {
    id: requestRow.id,
    requestId: requestRow.id,
    title: requestRow.product,
    buyerId,
    buyerName: requestRow.buyerName || "Garment buyer",
    buyerEmail: requestRow.ownerEmail || "",
    factoryId: null,
    productType: requestRow.category || "Other",
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 0,
    targetDeliveryDate: requestRow.deadline,
    deadline: requestRow.deadline,
    targetPricePerUnit: requestRow.budget ? Number(requestRow.budget) : null,
    currency: "USD",
    status: "PENDING_QUOTE",
    location: requestRow.location || "",
    specifications: {
      category: requestRow.category || "",
      fabricType: requestRow.fabric || "",
      processes,
      quality: requestRow.quality || "",
      additionalNotes: requestRow.instructions || "",
      referenceFileNames: requestRow.referenceFiles?.map((file) => file.name) || [],
    },
    createdAt: requestRow.createdAt || now,
    updatedAt: now,
  });
}

function mergeFactoryOpportunities(
  current: FactoryOpportunity[],
  incoming: FactoryOpportunity[],
): FactoryOpportunity[] {
  const opportunities = new Map(current.map((request) => [request.id, request]));
  for (const request of incoming) {
    opportunities.set(request.id, { ...opportunities.get(request.id), ...request });
  }
  return [...opportunities.values()].sort((left, right) =>
    (right.createdAt ?? "").localeCompare(left.createdAt ?? ""),
  );
}

function notifyProductionRequestCreated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("garmentconnect:production-requests-updated"));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("garmentconnect-production-requests");
    channel.postMessage("updated");
    channel.close();
  }
}

const quotationRows: BuyerQuoteView[] = [
  { id: "demo-1", factory: "Evergreen Apparel Ltd.", location: "Dhaka, Bangladesh", product: "Organic cotton tees", price: "$4.20 / unit", delivery: "35 days", status: "Best match", tone: "teal" },
  { id: "demo-2", factory: "Meridian Garments", location: "Dhaka, Bangladesh", product: "Classic pique polos", price: "$5.65 / unit", delivery: "42 days", status: "New quote", tone: "blue" },
  { id: "demo-3", factory: "Thread & Loom Works", location: "Dhaka, Bangladesh", product: "Linen blend shirts", price: "$8.10 / unit", delivery: "38 days", status: "Under review", tone: "amber" },
  { id: "demo-4", factory: "Sunrise Manufacturing", location: "Dhaka, Bangladesh", product: "Organic cotton tees", price: "$4.45 / unit", delivery: "32 days", status: "Shortlisted", tone: "violet" },
];

function toBuyerQuoteView(quote: StoredQuote, orders: DashboardOrder[] = []): BuyerQuoteView {
  const matchingOrder = orders.find((order) => order.quoteId === quote.id && order.status !== "CANCELLED");
  const status = matchingOrder?.status === "CONFIRMED"
    ? "Confirmed"
    : matchingOrder?.status === "PENDING_FACTORY_CONFIRMATION"
      ? "Order requested"
      : "New quote";
  const tone = matchingOrder?.status === "CONFIRMED"
    ? "teal"
    : matchingOrder?.status === "PENDING_FACTORY_CONFIRMATION"
      ? "violet"
      : "blue";

  return {
    id: quote.id,
    factory: quote.factoryName,
    location: quote.factoryLocation || "Location not provided",
    product: quote.product,
    price: `${quote.currency} ${quote.pricePerUnit.toFixed(2)} / unit`,
    delivery: quote.leadTime,
    status,
    tone,
    quote,
  };
}

function enrichBuyerRequestRow(
  row: BuyerRequestRow,
  quotes: StoredQuote[],
  orders: DashboardOrder[],
): BuyerRequestRow {
  const matchingQuotes = quotes.filter((quote) => quote.requestId === row.id);
  const matchingOrders = orders.filter((order) => order.requestId === row.id && order.status !== "CANCELLED");
  const responseCount = Math.max(row.responseCount ?? 0, matchingQuotes.length);

  if (matchingOrders.some((order) => order.status === "CONFIRMED")) {
    return { ...row, responseCount, status: "Order confirmed", tone: "teal" };
  }
  if (matchingOrders.some((order) => order.status === "PENDING_FACTORY_CONFIRMATION")) {
    return { ...row, responseCount, status: "Order requested", tone: "blue" };
  }
  if (matchingQuotes.length > 0) {
    return { ...row, responseCount, status: "Quotations received", tone: "teal" };
  }
  return { ...row, responseCount };
}

function toStoredQuote(data: Record<string, unknown>, documentId: string): StoredQuote | null {
  const pricePerUnit = Number(data.pricePerUnit);
  const requestId = getText(data.requestId);
  const product = getText(data.product);
  if (!requestId || !product || !Number.isFinite(pricePerUnit) || pricePerUnit <= 0) return null;
  return {
    id: documentId,
    requestId,
    buyerId: getText(data.buyerId),
    buyerEmail: getText(data.buyerEmail),
    buyerName: getText(data.buyerName),
    factoryId: getText(data.factoryId),
    factoryEmail: getText(data.factoryEmail),
    factoryName: getText(data.factoryName) || "Factory",
    factoryLocation: getText(data.factoryLocation),
    product,
    quantity: getText(data.quantity),
    pricePerUnit,
    currency: getText(data.currency) || "USD",
    leadTime: getText(data.leadTime),
    terms: getText(data.terms),
    status: "PENDING",
    createdAt: getText(data.createdAt),
    category: getText(data.category),
    targetDeliveryDate: getText(data.targetDeliveryDate),
    isOnline: true,
  };
}

function toDashboardOrder(data: Record<string, unknown>, documentId: string): DashboardOrder | null {
  const quoteId = getText(data.quoteId);
  const requestId = getText(data.requestId);
  const status = getText(data.status);
  const pricePerUnit = Number(data.pricePerUnit);
  if (!quoteId || !requestId || !Number.isFinite(pricePerUnit) || pricePerUnit <= 0 ||
    !["PENDING_FACTORY_CONFIRMATION", "CONFIRMED", "CANCELLED"].includes(status)) return null;
  const rawProgress = Number(data.productionProgress);
  const hasProgress =
    data.productionProgress !== undefined &&
    data.productionProgress !== null &&
    Number.isFinite(rawProgress) &&
    rawProgress >= 0 &&
    rawProgress <= 100;
  return {
    id: documentId,
    quoteId,
    requestId,
    buyerId: getText(data.buyerId),
    buyerEmail: getText(data.buyerEmail),
    buyerName: getText(data.buyerName),
    factoryId: getText(data.factoryId),
    factoryEmail: getText(data.factoryEmail),
    factoryName: getText(data.factoryName),
    product: getText(data.title) || getText(data.product),
    productType: getText(data.productType) || "Other",
    quantity: getText(data.quantity),
    targetDeliveryDate: getText(data.targetDeliveryDate),
    pricePerUnit,
    currency: getText(data.currency) || "USD",
    terms: getText(data.terms),
    status: status as DashboardOrder["status"],
    productionStage: getText(data.productionStage) || undefined,
    productionProgress: hasProgress ? Math.round(rawProgress) : undefined,
    productionNotes: getText(data.productionNotes) || undefined,
    createdAt: getText(data.createdAt),
    updatedAt: getText(data.updatedAt),
    isOnline: true,
  };
}

function mergeStoredQuotes(current: StoredQuote[], incoming: StoredQuote[]): StoredQuote[] {
  const quotes = new Map(current.map((quote) => [quote.id, quote]));
  for (const quote of incoming) {
    const existing = quotes.get(quote.id);
    quotes.set(quote.id, existing
      ? { ...existing, ...quote, isOnline: Boolean(existing.isOnline || quote.isOnline) }
      : quote);
  }
  return [...quotes.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

const buyerRequests: FactoryOpportunity[] = [
  { id: "RFQ-4028", buyer: "Northstar Studio", product: "Heavyweight crewneck tee", quantity: "8,000 pcs", deadline: "Dec 18, 2026", location: "Copenhagen, Denmark", match: 98 },
  { id: "RFQ-4021", buyer: "Common Ground Co.", product: "Organic cotton polo", quantity: "3,500 pcs", deadline: "Dec 24, 2026", location: "Portland, USA", match: 94 },
  { id: "RFQ-4014", buyer: "Sunday Supply", product: "Custom embroidered hoodie", quantity: "2,000 pcs", deadline: "Jan 05, 2027", location: "London, UK", match: 89 },
];

const orderRows = [
  { id: "ORD-2804", buyer: "Northstar Studio", product: "Organic cotton tees", quantity: "5,000 pcs", date: "Nov 28, 2026", progress: 72, status: "In production", tone: "blue" },
  { id: "ORD-2798", buyer: "Fieldwork Goods", product: "Relaxed-fit overshirt", quantity: "1,200 pcs", date: "Dec 03, 2026", progress: 46, status: "In production", tone: "blue" },
  { id: "ORD-2786", buyer: "Common Ground Co.", product: "Pique polo shirts", quantity: "2,400 pcs", date: "Nov 20, 2026", progress: 100, status: "Ready to ship", tone: "teal" },
  { id: "ORD-2764", buyer: "Fieldwork Goods", product: "Cotton lounge set", quantity: "900 pcs", date: "Nov 02, 2026", progress: 100, status: "Completed", tone: "teal" },
];

const quotationsFactory = [
  { buyer: "Northstar Studio", product: "Heavyweight crewneck tee", price: "$6.80 / unit", delivery: "40 days", status: "Awaiting response", tone: "amber" },
  { buyer: "Fieldwork Goods", product: "Organic cotton polo", price: "$8.15 / unit", delivery: "35 days", status: "Shortlisted", tone: "teal" },
  { buyer: "Common Ground Co.", product: "Custom hoodie", price: "$12.40 / unit", delivery: "48 days", status: "Negotiating", tone: "blue" },
];

const processOptions = ["Cutting", "Sewing", "Knitting", "Dyeing", "Washing", "Printing", "Embroidery", "Finishing"];
const productOptions = ["T-shirt", "Polo shirt", "Shirt", "Jeans", "Jacket", "Sweater", "Hoodie"];
const factoryProductOptions = [...productOptions, "Activewear", "Other"];

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function DashboardBrand({ role }: { role?: DashboardRole }) {
  return (
    <div className="workspace-brand">
      <span className="workspace-brand-icon"><Shirt size={19} /></span>
      <span className="workspace-brand-text">
        <strong>TechGarments</strong>
        {role && <small>{role === "factory" ? "Factory Portal" : "Buyer Portal"}</small>}
      </span>
    </div>
  );
}

function StatusBadge({ children, tone = "blue" }: { children: React.ReactNode; tone?: string }) {
  return <span className={`workspace-badge badge-${tone}`}><span />{children}</span>;
}

function SectionHeading({
  eyebrow,
  title,
  description,
  action,
  onAction,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="workspace-section-heading">
      <div>
        {eyebrow && <span className="workspace-eyebrow">{eyebrow}</span>}
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action && <button className="workspace-text-action" onClick={onAction}>{action}<ArrowRight size={15} /></button>}
    </div>
  );
}

function StatCard({ stat }: { stat: StatCardItem }) {
  const Icon = stat.icon;
  const trend = stat.trend;
  return (
    <article className="workspace-stat-card">
      <div className="stat-topline">
        <span className={`stat-icon-box stat-${stat.color}`}><Icon size={18} /></span>
        <button aria-label={`More about ${stat.label}`} className="icon-quiet"><MoreHorizontal size={19} /></button>
      </div>
      <span className="stat-label">{stat.label}</span>
      <div className="stat-value-line">
        <strong>{stat.value}</strong>
        {stat.suffix && <span>{stat.suffix}</span>}
      </div>
      <div className={`stat-change ${trend === "up" ? "change-up" : ""}`}>
        {trend === "up" ? <ArrowUpRight size={13} /> : <CheckCircle2 size={13} />}
        {stat.change}
      </div>
    </article>
  );
}

function FactoryImage({ factory, className = "" }: { factory: FactoryCard; className?: string }) {
  return (
    <div
      className={`factory-image ${className}`}
      role="img"
      aria-label={`${factory.name} apparel manufacturing`}
      style={{ backgroundImage: `linear-gradient(180deg, rgba(16, 36, 48, .02), rgba(16, 36, 48, .18)), url("${factory.image}")` }}
    >
      {factory.verified && <span className="image-verified"><BadgeCheck size={14} /> Verified</span>}
    </div>
  );
}

function FactoryCardView({
  factory,
  saved,
  onSave,
  onContact,
  onMessage,
}: {
  factory: FactoryCard;
  saved: boolean;
  onSave: () => void;
  onContact: () => void;
  onMessage?: () => void;
}) {
  return (
    <article className="factory-card">
      <FactoryImage factory={factory} />
      <div className="factory-card-body">
        <div className="factory-card-title">
          <div>
            <h3>{factory.name}</h3>
            <p><span className="location-pin">⌖</span> {[factory.city, factory.country].filter(Boolean).join(", ") || "Location not provided"}</p>
          </div>
        </div>
        <div className="factory-tags">
          {[...new Set([...factory.processes, ...factory.products])].length
            ? [...new Set([...factory.processes, ...factory.products])].map((tag) => <span key={tag}>{tag}</span>)
            : <span>Capabilities not provided</span>}
        </div>
        <div className="factory-card-meta">
          <span><Activity size={14} /> {factory.monthlyCapacity ? `${factory.monthlyCapacity.toLocaleString()} pcs / month` : "Capacity not provided"}</span>
        </div>
        <div className="factory-card-actions">
          <button className="small-primary" onClick={onContact}>View profile <ArrowRight size={14} /></button>
          {onMessage
            ? <button className="contact-factory-button" onClick={onMessage}><MessageSquare size={14} /> Contact</button>
            : <button className={`save-factory ${saved ? "saved" : ""}`} onClick={onSave} aria-label={saved ? "Remove saved factory" : "Save factory"}>
              {saved ? <Heart size={16} fill="currentColor" /> : <Bookmark size={16} />}
            </button>}
        </div>
      </div>
    </article>
  );
}

function DataTable({
  headers,
  children,
  className = "",
}: {
  headers: string[];
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`workspace-table-wrap ${className}`}>
      <table className="workspace-table">
        <thead><tr>{headers.map((header, index) => <th key={`${header || "col"}-${index}`}>{header}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  variant = "plain",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "plain" | "primary";
}) {
  return <button className={`table-action ${variant === "primary" ? "table-action-primary" : ""}`} onClick={onClick}>{children}</button>;
}

function BuyerOverview({
  onNavigate,
  saved,
  onToggleSave,
  onViewFactory,
  onMessageFactory,
  firstName,
  requests,
  quotes,
  orders,
  productionOverrides = {},
  factories,
  factoriesLoading,
  factoryDirectoryError,
}: {
  onNavigate: (label: string) => void;
  saved: string[];
  onToggleSave: (name: string) => void;
  onViewFactory: (factory: FactoryCard) => void;
  onMessageFactory: (factory: FactoryCard) => void;
  firstName: string;
  requests: BuyerRequestRow[];
  quotes: StoredQuote[];
  orders: DashboardOrder[];
  productionOverrides?: Record<string, ProductionLineOverride>;
  factories: FactoryCard[];
  factoriesLoading: boolean;
  factoryDirectoryError: string;
}) {
  const todayLabel = formatWorkspaceDate();
  const greeting = getTimeGreeting();
  const realRequests = requests.filter((row) => !row.id.startsWith("RFQ-"));
  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const confirmedOrdersCount = activeOrders.filter((order) => order.status === "CONFIRMED").length;
  const pendingOrdersCount = activeOrders.filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION").length;
  const quotedRequestsCount = realRequests.filter((row) =>
    row.status === "Quotations received" || row.status === "Order requested" || row.status === "Order confirmed",
  ).length;
  const openQuotesCount = quotes.filter((quote) =>
    !activeOrders.some((order) => order.quoteId === quote.id),
  ).length;
  const verifiedFactoriesCount = factories.filter((factory) => factory.verified).length;

  const liveBuyerStats: StatCardItem[] = [
    {
      label: "Active requests",
      value: String(realRequests.length).padStart(2, "0"),
      change: realRequests.length ? `${quotedRequestsCount} with responses` : "Post a production request",
      icon: ClipboardList,
      color: "mint",
      trend: realRequests.length > 0 ? "up" : "steady",
    },
    {
      label: "Received quotations",
      value: String(quotes.length).padStart(2, "0"),
      change: quotes.length ? `${openQuotesCount} awaiting decision` : "No live quotes yet",
      icon: FileText,
      color: "blue",
      trend: quotes.length > 0 ? "up" : "steady",
    },
    {
      label: "Active orders",
      value: String(activeOrders.length).padStart(2, "0"),
      change: activeOrders.length
        ? `${confirmedOrdersCount} confirmed · ${pendingOrdersCount} awaiting`
        : "No active orders yet",
      icon: Package,
      color: "violet",
      trend: activeOrders.length > 0 ? "up" : "steady",
    },
    {
      label: "Registered factories",
      value: String(factories.length).padStart(2, "0"),
      change: factoriesLoading
        ? "Syncing directory..."
        : verifiedFactoriesCount > 0
          ? `${verifiedFactoriesCount} verified partners`
          : "Explore factory profiles",
      icon: Star,
      color: "amber",
      trend: factories.length > 0 ? "up" : "steady",
    },
  ];

  const liveOrderCards = activeOrders.map((order, idx) => {
    const snap = getOrderProductionSnapshot(order, productionOverrides, idx);
    return {
      id: order.id,
      product: order.product,
      quantity: order.quantity,
      date: formatGarmentDate(order.targetDeliveryDate, "Not specified"),
      progress: snap.progress,
      stage: snap.stage,
      status: snap.statusLabel,
      tone: snap.tone,
    };
  });
  const demoOrderCards = orderRows.map((row, idx) => {
    const override = productionOverrides[row.id];
    const stage = override?.stage ?? DEFAULT_FLOOR_STAGES[idx % DEFAULT_FLOOR_STAGES.length];
    const progress = override ? override.progress : row.progress;
    const status = deriveProductionStatus(stage, progress, row.status);
    return {
      ...row,
      stage,
      progress,
      status,
      tone: progress >= 95 ? "teal" : "blue",
    };
  });
  const overviewQuotes = [...quotes.map((quote) => toBuyerQuoteView(quote, orders)), ...quotationRows].slice(0, 3);
  const overviewOrders = liveOrderCards.length > 0 ? liveOrderCards.slice(0, 4) : demoOrderCards.slice(0, 2);

  return (
    <>
      <div className="welcome-row">
        <div>
          <span className="workspace-eyebrow">{todayLabel}</span>
          <h1>{greeting}, {firstName} <span>✦</span></h1>
          <p>Here&apos;s what&apos;s happening with your production today.</p>
        </div>
        <button className="workspace-primary-button" onClick={() => onNavigate("Post Production Request")}><Plus size={16} /> New production request</button>
      </div>
      <div className="workspace-stats">{liveBuyerStats.map((stat) => <StatCard key={stat.label} stat={stat} />)}</div>
      <section className="workspace-section">
        <SectionHeading eyebrow="DISCOVER MANUFACTURERS" title="Registered factory profiles" description="Explore manufacturing profiles registered on TechGarments." action="Explore all factories" onAction={() => onNavigate("Find Factories")} />
        {factoryDirectoryError && <p className="factory-directory-notice" role="status">{factoryDirectoryError}</p>}
        <div className="factory-card-grid">
          {factories.slice(0, 3).map((factory) => (
            <FactoryCardView
              key={factory.id}
              factory={factory}
              saved={saved.includes(factory.id)}
              onSave={() => onToggleSave(factory.id)}
              onContact={() => onViewFactory(factory)}
              onMessage={() => onMessageFactory(factory)}
            />
          ))}
          {!factories.length && <p className="factory-directory-notice" role="status">{factoriesLoading ? "Loading registered factory profiles..." : "No registered factory profiles are available yet."}</p>}
        </div>
      </section>
      <div className="workspace-two-col">
        <section className="workspace-panel">
          <SectionHeading title="Recent production requests" action="View all" onAction={() => onNavigate("My Requests")} />
          <DataTable headers={["Request", "Quantity", "Deadline", "Status", ""]}>
            {requests.slice(0, 3).map((row) => (
              <tr key={row.id}>
                <td><strong className="table-main">{row.product}</strong><span className="table-sub">{row.id}</span></td>
                <td>{row.quantity}</td><td>{row.deadline}</td><td><StatusBadge tone={row.tone}>{row.status}</StatusBadge></td>
                <td><ActionButton onClick={() => onNavigate("My Requests")}>Details</ActionButton></td>
              </tr>
            ))}
          </DataTable>
        </section>
        <section className="workspace-panel">
          <SectionHeading title="Recent quotations" action="Compare all" onAction={() => onNavigate("Received Quotations")} />
          <div className="quotation-list">
            {overviewQuotes.map((quote) => (
              <article className="quotation-item" key={quote.id}>
                <span className="quote-avatar">{initials(quote.factory)}</span>
                <div className="quote-info"><strong>{quote.factory}</strong><span>{quote.product}</span><div><b>{quote.price}</b><span> · {quote.delivery}</span><span> · {quote.status}</span></div></div>
                <button className="quote-compare" onClick={() => onNavigate("Received Quotations")}>Compare</button>
              </article>
            ))}
          </div>
        </section>
      </div>
      <section className="workspace-panel buyer-order-panel">
        <SectionHeading title="Orders in progress" action="Track orders" onAction={() => onNavigate("My Orders")} />
        <div className="order-progress-grid">
          {overviewOrders.map((order) => (
            <div className="mini-order" key={order.id} onClick={() => onNavigate("My Orders")} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onNavigate("My Orders"); }}>
              <div className="mini-order-top"><span className="order-id">{order.id}</span><StatusBadge tone={order.tone}>{order.status}</StatusBadge></div>
              <strong>{order.product}</strong><span>{order.quantity} <span className="order-dot">·</span> Due {order.date}</span>
              <ProgressBar value={order.progress} label={order.stage || "Production progress"} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function FactoryOverview({
  onNavigate,
  onViewOpportunity,
  onQuoteOpportunity,
  onConfirmOrder,
  firstName,
  factoryProfile,
  requests,
  quotes,
  orders,
  requestFeedError,
}: {
  onNavigate: (label: string) => void;
  onViewOpportunity: (request: FactoryOpportunity) => void;
  onQuoteOpportunity: (request: FactoryOpportunity) => void;
  onConfirmOrder: (orderId: string) => Promise<void>;
  firstName: string;
  factoryProfile?: FactoryProfileDetails;
  requests: FactoryOpportunity[];
  quotes: StoredQuote[];
  orders: DashboardOrder[];
  requestFeedError: string;
}) {
  const [confirmingOrderId, setConfirmingOrderId] = useState("");
  const [confirmError, setConfirmError] = useState("");

  const today = new Date();
  const todayLabel = formatWorkspaceDate(today);
  const greeting = getTimeGreeting(today);
  const currentMonthIndex = today.getMonth();

  const {
    totalCapacity,
    bookedUnits,
    availableUnits,
    bookedPct,
    availablePct,
    confirmedOrders,
    pendingOrders,
    activeOrders,
  } = computeFactoryCapacityMetrics(factoryProfile, orders);

  const unquotedRequestsCount = requests.filter((request) =>
    !quotes.some((quote) => quote.requestId === request.id),
  ).length;
  const capabilityMatchedCount = requests.filter((request) =>
    matchesFactoryCapabilities(request, factoryProfile),
  ).length;

  const liveFactoryStats: StatCardItem[] = [
    {
      label: "Monthly capacity",
      value: formatCompactPcs(totalCapacity),
      suffix: "pcs",
      change: factoryProfile?.products?.length
        ? `Across ${factoryProfile.products.length} product categories`
        : "Configured capacity",
      icon: Gauge,
      color: "mint",
      trend: "steady",
    },
    {
      label: "Available capacity",
      value: formatCompactPcs(availableUnits),
      suffix: "pcs",
      change: `${availablePct}% available · ${bookedUnits.toLocaleString()} booked`,
      icon: Activity,
      color: "blue",
      trend: bookedUnits > 0 ? "up" : "steady",
    },
    {
      label: "New buyer requests",
      value: String(requests.length).padStart(2, "0"),
      change: requests.length
        ? `${unquotedRequestsCount} unquoted · ${capabilityMatchedCount} match profile`
        : "No open requests yet",
      icon: Mail,
      color: "amber",
      trend: requests.length > 0 ? "up" : "steady",
    },
    {
      label: "Active orders",
      value: String(activeOrders.length).padStart(2, "0"),
      change: activeOrders.length
        ? `${confirmedOrders.length} confirmed · ${pendingOrders.length} awaiting`
        : "No active orders yet",
      icon: Package,
      color: "violet",
      trend: activeOrders.length > 0 ? "up" : "steady",
    },
  ];

  const monthlyUtilization = [46, 61, 55, 74, 62, 72, 68, 80, 73, 76, 66, 70].map(
    (baseline, index) => (index === currentMonthIndex ? bookedPct : Math.max(bookedPct, baseline > bookedPct && bookedUnits > 0 ? Math.min(95, Math.round((baseline + bookedPct) / 2)) : bookedPct)),
  );
  const opportunities = [...requests, ...buyerRequests].slice(0, 3);

  async function handleQuickConfirm(orderId: string) {
    if (confirmingOrderId) return;
    setConfirmingOrderId(orderId);
    setConfirmError("");
    try {
      await onConfirmOrder(orderId);
    } catch (error) {
      setConfirmError(error instanceof Error ? error.message : "Could not confirm order request.");
    } finally {
      setConfirmingOrderId("");
    }
  }

  return (
    <>
      <div className="welcome-row">
        <div>
          <span className="workspace-eyebrow">{todayLabel}</span>
          <h1>{greeting}, {firstName} <span>✦</span></h1>
          <p>Your factory snapshot updates automatically with your capacity, quotes, and orders.</p>
        </div>
        <button className="workspace-primary-button" onClick={() => onNavigate("Available Capacity")}><Gauge size={16} /> Update capacity</button>
      </div>
      <div className="workspace-stats">{liveFactoryStats.map((stat) => <StatCard key={stat.label} stat={stat} />)}</div>
      <div className="workspace-two-col factory-overview-top">
        <section className="workspace-panel capacity-panel">
          <SectionHeading title="Production capacity" action="Manage capacity" onAction={() => onNavigate("Available Capacity")} />
          <div className="capacity-summary">
            <div><strong>{totalCapacity.toLocaleString()}</strong><span>pcs total monthly capacity</span></div>
            <div className="capacity-legend"><span><i className="legend-booked" />Booked <b>{bookedUnits.toLocaleString()}</b></span><span><i className="legend-available" />Available <b>{availableUnits.toLocaleString()}</b></span></div>
          </div>
          <div className="capacity-bar"><span style={{ width: `${bookedPct}%` }} /></div>
          <div className="capacity-bar-labels"><span>{bookedPct}% capacity booked</span><span>{availablePct}% available</span></div>
          <div className="capacity-chart" aria-label="Monthly capacity overview chart">
            {monthlyUtilization.map((height, index) => (
              <div className="capacity-column" key={`month-${index}`}><span className="capacity-booked" style={{ height: `${height}%` }} /><span className="capacity-free" style={{ height: `${100 - height}%` }} /></div>
            ))}
          </div>
          <div className="capacity-months"><span>Jan</span><span>Feb</span><span>Mar</span><span>Apr</span><span>May</span><span>Jun</span><span>Jul</span><span>Aug</span><span>Sep</span><span>Oct</span><span>Nov</span><span>Dec</span></div>
        </section>
        <section className="workspace-panel opportunity-panel">
          <SectionHeading eyebrow="AI OPPORTUNITY MATCHING" title="Made for your capabilities" action="See all" onAction={() => onNavigate("Buyer Requests")} />
          <p className="panel-helper">Buyer requests matched to your production profile.</p>
          {opportunities.slice(0, 2).map((request) => {
            const matchingOrder = orders.find((order) => order.requestId === request.id && order.status !== "CANCELLED");
            const matchingQuote = quotes.find((quote) => quote.requestId === request.id);
            const chipLabel = matchingOrder?.status === "CONFIRMED"
              ? "Order confirmed"
              : matchingOrder
                ? "Order requested"
                : matchingQuote
                  ? "Quotation sent"
                  : typeof request.match === "number"
                    ? `${request.match}% match`
                    : matchesFactoryCapabilities(request, factoryProfile)
                      ? "Capability match"
                      : "New request";
            return (
              <article className="opportunity-item" key={request.id}>
                <div className="opportunity-top"><span className="match-chip">{typeof request.match === "number" ? <><Sparkles size={12} /> {chipLabel}</> : chipLabel}</span><span className="request-time"><Clock3 size={12} /> {request.createdAt ? "Recently posted" : "Sample"}</span></div>
                <strong>{request.product}</strong>
                <span>{request.buyer} <i>·</i> {request.quantity}</span>
                <div className="opportunity-bottom"><span><CalendarDays size={13} /> Due {request.deadline}</span><button onClick={() => onViewOpportunity(request)}>View request <ArrowRight size={13} /></button></div>
              </article>
            );
          })}
        </section>
      </div>
      <section className="workspace-panel buyer-order-panel">
        <SectionHeading title="Recent order requests" description="Track incoming buyer orders and confirm production directly from overview." action="View all orders" onAction={() => onNavigate("Received Orders")} />
        {confirmError && <p className="field-error" role="alert">{confirmError}</p>}
        {activeOrders.length > 0 ? (
          <DataTable headers={["Order", "Buyer", "Product", "Quantity", "Status", ""]}>
            {activeOrders.slice(0, 4).map((order) => (
              <tr key={order.id}>
                <td><strong className="table-main">{order.id}</strong><span className="table-sub">{order.requestId}</span></td>
                <td>{order.buyerName}</td>
                <td>{order.product}</td>
                <td>{order.quantity}</td>
                <td><StatusBadge tone={order.status === "CONFIRMED" ? "teal" : "amber"}>{order.status === "CONFIRMED" ? "Confirmed" : "Awaiting confirmation"}</StatusBadge></td>
                <td>
                  {order.status === "PENDING_FACTORY_CONFIRMATION" ? (
                    <ActionButton variant="primary" onClick={() => void handleQuickConfirm(order.id)}>
                      {confirmingOrderId === order.id ? "Confirming..." : "Confirm order"}
                    </ActionButton>
                  ) : (
                    <ActionButton onClick={() => onNavigate("Received Orders")}>Details</ActionButton>
                  )}
                </td>
              </tr>
            ))}
          </DataTable>
        ) : (
          <p className="request-storage-notice" role="status">Order requests from buyers will appear here as soon as a buyer selects one of your quotations.</p>
        )}
      </section>
      <section className="workspace-panel">
        <SectionHeading title="New buyer requests" description="Recent opportunities looking for a manufacturing partner." action="View all requests" onAction={() => onNavigate("Buyer Requests")} />
        {requestFeedError && <div className="request-storage-notice" role="status">{requestFeedError}</div>}
        <BuyerRequestTable rows={opportunities} onView={onViewOpportunity} onQuote={onQuoteOpportunity} />
      </section>
    </>
  );
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  return <div className="progress-wrap"><div className="progress-track"><span style={{ width: `${value}%` }} /></div><div className="progress-info"><span>{label}</span><b>{value}%</b></div></div>;
}

function BuyerRequestTable({
  rows,
  onView,
  onQuote,
}: {
  rows: FactoryOpportunity[];
  onView: (request: FactoryOpportunity) => void;
  onQuote: (request: FactoryOpportunity) => void;
}) {
  return (
    <DataTable headers={["Request", "Buyer", "Quantity", "Deadline", "AI match", ""]}>
      {rows.map((request) => (
        <tr key={request.id}>
          <td><strong className="table-main">{request.product}</strong><span className="table-sub">{request.id}</span></td>
          <td>{request.buyer}</td><td>{request.quantity}</td><td>{request.deadline}</td>
          <td><span className="match-text">{typeof request.match === "number" ? <><Sparkles size={13} /> {request.match}%</> : "New"}</span></td>
          <td className="table-actions-cell"><ActionButton onClick={() => onView(request)}>Details</ActionButton><ActionButton variant="primary" onClick={() => onQuote(request)}>Quote</ActionButton></td>
        </tr>
      ))}
    </DataTable>
  );
}

function Marketplace({
  factories,
  factoriesLoading,
  factoryDirectoryError,
  saved,
  onToggleSave,
  onViewFactory,
}: {
  factories: FactoryCard[];
  factoriesLoading: boolean;
  factoryDirectoryError: string;
  saved: string[];
  onToggleSave: (name: string) => void;
  onViewFactory: (factory: FactoryCard) => void;
}) {
  const [search, setSearch] = useState("");
  const [location, setLocation] = useState("Any location");
  const [category, setCategory] = useState("All categories");
  const [process, setProcess] = useState("All processes");
  const [capacity, setCapacity] = useState("Any capacity");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState("Name");
  const locations = [...new Set(factories.map((factory) => factory.country).filter(Boolean))].sort();
  const categories = [...new Set(factories.flatMap((factory) => factory.products))].sort();
  const filtered = factories.filter((factory) => {
    const text = `${factory.name} ${factory.city} ${factory.country} ${factory.processes.join(" ")} ${factory.products.join(" ")}`.toLowerCase();
    const processMatches = process === "All processes" || factory.processes.some((value) => value.toLowerCase().includes(process.toLowerCase()));
    const capacityValue = factory.monthlyCapacity ?? -1;
    return text.includes(search.toLowerCase()) &&
      (location === "Any location" || factory.country === location) &&
      (category === "All categories" || factory.products.includes(category)) &&
      processMatches &&
      (capacity === "Any capacity" ||
        (capacity === "Under 30k" && capacityValue < 30000) ||
        (capacity === "30k–40k" && capacityValue >= 30000 && capacityValue <= 40000) ||
        (capacity === "40k+" && capacityValue > 40000)) &&
      (!verifiedOnly || factory.verified);
  }).sort((a, b) => sort === "Capacity"
    ? (b.monthlyCapacity ?? -1) - (a.monthlyCapacity ?? -1)
    : a.name.localeCompare(b.name));
  return (
    <>
      <SectionHeading eyebrow="DISCOVER YOUR NEXT PARTNER" title="Find a factory" description="Explore registered manufacturing profiles and compare their stated capabilities." />
      <div className="market-search-panel">
        <label className="market-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search factory, capability or location..." /></label>
        <label className="market-select"><span>Location</span><select value={location} onChange={(event) => setLocation(event.target.value)}><option>Any location</option>{locations.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></label>
        <label className="market-select"><span>Product category</span><select value={category} onChange={(event) => setCategory(event.target.value)}><option>All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></label>
        <label className="market-select"><span>Process</span><select value={process} onChange={(event) => setProcess(event.target.value)}><option>All processes</option>{processOptions.map((option) => <option key={option}>{option}</option>)}</select><ChevronDown size={14} /></label>
        <label className="market-select"><span>Available capacity</span><select value={capacity} onChange={(event) => setCapacity(event.target.value)}><option>Any capacity</option><option>Under 30k</option><option>30k–40k</option><option>40k+</option></select><ChevronDown size={14} /></label>
        <button className={`verification-filter ${verifiedOnly ? "filter-selected" : ""}`} onClick={() => setVerifiedOnly((current) => !current)}><BadgeCheck size={15} /> Verified only</button>
      </div>
      {factoryDirectoryError && <p className="factory-directory-notice" role="status">{factoryDirectoryError}</p>}
      <div className="market-results-line"><span><strong>{filtered.length} factories</strong> match your search</span><label><SlidersHorizontal size={14} /><span>Sort:</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option>Name</option><option>Capacity</option></select><ChevronDown size={13} /></label></div>
      {filtered.length > 0 ? (
        <div className="marketplace-grid">
          {filtered.map((factory) => <FactoryCardView key={factory.id} factory={factory} saved={saved.includes(factory.id)} onSave={() => onToggleSave(factory.id)} onContact={() => onViewFactory(factory)} />)}
        </div>
      ) : factoriesLoading ? <p className="factory-directory-notice" role="status">Loading registered factory profiles...</p>
        : factories.length === 0 ? <EmptyState title="No registered factories yet" description="Factory profiles will appear here after manufacturers register and share their details." action="Refresh directory" onAction={() => window.location.reload()} />
          : <EmptyState title="No factories found" description="Try adjusting your search or filters to discover more partners." action="Clear filters" onAction={() => { setSearch(""); setLocation("Any location"); setCategory("All categories"); setProcess("All processes"); setCapacity("Any capacity"); setVerifiedOnly(false); }} />}
    </>
  );
}

function formatFileSize(size: number) {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function ReferenceFilePreview({
  file,
  onRemove,
}: {
  file: File;
  onRemove?: () => void;
}) {
  const previewRef = useRef<HTMLAnchorElement>(null);
  const isImage = file.type.startsWith("image/");

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const preview = previewRef.current;
    if (preview) {
      preview.href = url;
      if (isImage) preview.style.backgroundImage = `url("${url}")`;
    }
    return () => {
      URL.revokeObjectURL(url);
      if (preview) {
        preview.removeAttribute("href");
        preview.style.backgroundImage = "";
      }
    };
  }, [file, isImage]);

  return (
    <div className="request-file-item">
      <a
        ref={previewRef}
        className={`request-file-preview${isImage ? " request-file-image" : ""}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`Open reference file ${file.name}`}
      >
        {!isImage && <FileText size={20} />}
      </a>
      <span className="request-file-info"><b title={file.name}>{file.name}</b><small>{formatFileSize(file.size)}</small></span>
      {onRemove && <button type="button" className="request-file-remove" aria-label={`Remove ${file.name}`} onClick={onRemove}><X size={14} /></button>}
    </div>
  );
}

function PostRequest({ onSubmitted }: { onSubmitted: (request: BuyerRequestRow) => Promise<RequestSubmissionResult> }) {
  const [files, setFiles] = useState<File[]>([]);
  const [selectedProcesses, setSelectedProcesses] = useState<string[]>([]);
  const [submissionResult, setSubmissionResult] = useState<RequestSubmissionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fileError, setFileError] = useState("");
  const [submitError, setSubmitError] = useState("");

  function toggleProcess(process: string) {
    setSelectedProcesses((current) => current.includes(process)
      ? current.filter((item) => item !== process)
      : [...current, process]);
    setSubmissionResult(null);
    setSubmitError("");
  }

  function addFiles(incomingFiles: FileList | File[]) {
    const accepted: File[] = [];
    let rejected = false;
    for (const file of Array.from(incomingFiles)) {
      const validType = file.type.startsWith("image/") ||
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf");
      if (!validType || file.size > 10 * 1024 * 1024) {
        rejected = true;
      } else {
        accepted.push(file);
      }
    }

    if (accepted.length) {
      setFiles((current) => [...current, ...accepted]);
      setSubmissionResult(null);
    }
    setFileError(rejected ? "Some files were not added. Use an image or PDF no larger than 10 MB per file." : "");
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const value = (name: string) => String(values.get(name) ?? "").trim();
    const deliveryDate = value("deliveryDate");
    const deadline = formatGarmentDate(deliveryDate, deliveryDate);

    const request: BuyerRequestRow = {
      id: `RFQ-${Date.now()}`,
      product: value("productName"),
      quantity: `${Number(value("quantity")).toLocaleString()} pcs`,
      deadline,
      status: "Matching",
      tone: "amber",
      createdAt: new Date().toISOString(),
      category: value("category"),
      fabric: value("fabric"),
      process: selectedProcesses,
      budget: value("budget"),
      quality: value("quality"),
      instructions: value("instructions"),
      referenceFiles: files,
    };

    setSubmitting(true);
    setSubmitError("");
    try {
      const result = await onSubmitted(request);
      form.reset();
      setFiles([]);
      setSelectedProcesses([]);
      setSubmissionResult(result);
    } catch (error) {
      console.error("[Buyer request] Failed to save production request:", error);
      setSubmitError(error instanceof Error ? error.message : "The request could not be saved. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <SectionHeading eyebrow="START A NEW PROJECT" title="Post a production request" description="Share your requirements and let the right factories come to you." />
      <form className="request-form workspace-panel" onSubmit={submit} onChange={() => { setSubmissionResult(null); setSubmitError(""); }}>
        <div className="request-form-section"><span className="form-step-number">01</span><div><h3>Product details</h3><p>Tell us what you&apos;re looking to make.</p></div></div>
        <div className="request-form-grid">
          <label className="workspace-field"><span>Product name *</span><input name="productName" required placeholder="e.g. Organic cotton crewneck tee" /></label>
          <label className="workspace-field"><span>Product category *</span><select name="category" required defaultValue=""><option value="" disabled>Select a category</option>{productOptions.map((option) => <option key={option}>{option}</option>)}</select></label>
          <label className="workspace-field"><span>Required quantity *</span><input name="quantity" required type="number" min="1" placeholder="e.g. 5,000" /></label>
          <label className="workspace-field"><span>Fabric type</span><select name="fabric" defaultValue=""><option value="">Select a fabric</option><option>Organic cotton jersey</option><option>French terry</option><option>Recycled polyester</option><option>Linen blend</option><option>Denim</option><option>Other</option></select></label>
          <div className="workspace-field">
            <span>Manufacturing processes (select all that apply)</span>
            <div className="selectable-chips" role="group" aria-label="Manufacturing processes">
              {processOptions.map((option) => (
                <button
                  type="button"
                  className={selectedProcesses.includes(option) ? "chip-selected" : ""}
                  aria-pressed={selectedProcesses.includes(option)}
                  key={option}
                  onClick={() => toggleProcess(option)}
                >
                  {selectedProcesses.includes(option) && <Check size={13} />}
                  {option}
                </button>
              ))}
            </div>
          </div>
          <label className="workspace-field"><span>Required delivery date *</span><input name="deliveryDate" type="date" min="2024-01-01" max="2099-12-31" required /></label>
          <label className="workspace-field"><span>Target budget (per unit)</span><div className="input-prefix"><span>$</span><input name="budget" type="number" min="0" step="0.01" placeholder="0.00" /></div></label>
          <label className="workspace-field"><span>Quality requirements</span><select name="quality" defaultValue=""><option value="">Select a standard</option><option>Standard quality</option><option>Premium quality</option><option>GOTS certified</option><option>OEKO-TEX certified</option></select></label>
          <label className="workspace-field field-full"><span>Additional instructions</span><textarea name="instructions" rows={4} placeholder="Share sizing, packaging or other production details..." /></label>
          <div className="workspace-field field-full upload-field">
            <span>Reference images</span>
            <span
              className="upload-drop"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files); }}
            >
              <Upload size={19} /><b>Click to upload</b> or drag and drop
              <small>Images or PDF up to 10 MB each</small>
              <input
                type="file"
                accept="image/*,.pdf,application/pdf"
                multiple
                aria-label="Upload reference images"
                onChange={(event) => {
                  if (event.currentTarget.files) addFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </span>
            {fileError && <span className="request-form-error" role="alert">{fileError}</span>}
            {files.length > 0 && <div className="request-file-list">{files.map((file, index) => <ReferenceFilePreview key={`${file.name}-${file.lastModified}-${index}`} file={file} onRemove={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} />)}</div>}
          </div>
        </div>
        {submissionResult && <div className={submissionResult.shared ? "inline-success" : "request-storage-notice"} role="status"><ShieldCheck size={16} /> {submissionResult.message}</div>}
        {submitError && <div className="request-form-error" role="alert">{submitError}</div>}
        <div className="request-form-footer"><span><ShieldCheck size={15} /> Requests and attachments are stored in this browser.</span><button type="submit" className="workspace-primary-button" disabled={submitting}>{submitting ? "Saving request..." : <>Save production request <ArrowRight size={15} /></>}</button></div>
      </form>
    </>
  );
}

function BuyerRequestsPage({
  requests,
  storageError,
  onNewRequest,
}: {
  requests: BuyerRequestRow[];
  storageError: string;
  onNewRequest: () => void;
}) {
  const [filter, setFilter] = useState("All requests");
  const rows = filter === "All requests" ? requests : requests.filter((request) => request.status === filter);
  const [selectedRequest, setSelectedRequest] = useState<BuyerRequestRow | null>(null);
  return (
    <>
      <SectionHeading eyebrow="YOUR PRODUCTION PIPELINE" title="My requests" description="Track open production briefs and compare factory responses." action="New request" onAction={onNewRequest} />
      <div className="request-storage-notice"><ShieldCheck size={15} /> Production requests sync online with connected factories and keep a local backup in this browser.</div>
      {storageError && <div className="request-form-error" role="alert">{storageError}</div>}
      <div className="workspace-panel">
        <div className="table-toolbar"><div className="table-tabs">{["All requests", "Matching", "Quotations received", "Order requested", "Order confirmed", "In review"].map((item) => <button className={filter === item ? "tab-active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div><button className="toolbar-filter"><Filter size={14} /> Filter</button></div>
        {rows.length ? (
          <DataTable headers={["Request", "Quantity", "Deadline", "Responses", "Status", ""]}>
            {rows.map((row) => <tr key={row.id}><td><strong className="table-main">{row.product}</strong><span className="table-sub">{row.id}</span></td><td>{row.quantity}</td><td>{row.deadline}</td><td>{row.responseCount ?? 0} factories</td><td><StatusBadge tone={row.tone}>{row.status}</StatusBadge></td><td><ActionButton onClick={() => setSelectedRequest(row)}>Details</ActionButton></td></tr>)}
          </DataTable>
        ) : <div className="request-empty-state"><ClipboardList size={20} /><b>No requests in this category.</b></div>}
      </div>
      {selectedRequest && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedRequest(null); }}>
          <section className="workspace-modal request-details-modal" role="dialog" aria-modal="true" aria-labelledby="request-details-title">
            <button className="modal-close" aria-label="Close request details" onClick={() => setSelectedRequest(null)}><X size={17} /></button>
            <span className="modal-icon"><ClipboardList size={21} /></span>
            <h2 id="request-details-title">{selectedRequest.product}</h2>
            <p>{selectedRequest.id} · {selectedRequest.status}</p>
            <div className="request-detail-grid">
              <span><small>Category</small><b>{selectedRequest.category || "Not specified"}</b></span>
              <span><small>Quantity</small><b>{selectedRequest.quantity}</b></span>
              <span><small>Fabric</small><b>{selectedRequest.fabric || "Not specified"}</b></span>
              <span><small>Processes</small><b>{Array.isArray(selectedRequest.process) ? selectedRequest.process.join(", ") || "Not specified" : selectedRequest.process || "Not specified"}</b></span>
              <span><small>Delivery date</small><b>{selectedRequest.deadline}</b></span>
              <span><small>Budget / unit</small><b>{selectedRequest.budget ? `$${selectedRequest.budget}` : "Not specified"}</b></span>
              <span><small>Quality</small><b>{selectedRequest.quality || "Not specified"}</b></span>
            </div>
            <div className="request-detail-instructions"><b>Additional instructions</b><p>{selectedRequest.instructions || "No additional instructions provided."}</p></div>
            <div className="request-detail-files">
              <b>Reference files ({selectedRequest.referenceFiles?.length ?? 0})</b>
              {selectedRequest.referenceFiles?.length
                ? <div className="request-file-list">{selectedRequest.referenceFiles.map((file, index) => <ReferenceFilePreview key={`${file.name}-${file.lastModified}-${index}`} file={file} />)}</div>
                : <p>No reference files were attached to this request.</p>}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function BuyerQuotations({
  onContact,
  onNavigate,
  onRequestOrder,
  onMessagePartner,
  orders,
  quotes: storedQuotes,
  quoteFeedError,
}: {
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  onRequestOrder: (quote: StoredQuote) => Promise<RequestSubmissionResult>;
  onMessagePartner?: (target: ChatPartnerTarget) => void;
  orders: DashboardOrder[];
  quotes: StoredQuote[];
  quoteFeedError: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedQuote, setSelectedQuote] = useState<StoredQuote | null>(null);
  const [filter, setFilter] = useState("All quotes");
  const [comparisonQuotes, setComparisonQuotes] = useState<BuyerQuoteView[] | null>(null);
  const [orderQuote, setOrderQuote] = useState<StoredQuote | null>(null);
  const [orderSaving, setOrderSaving] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [orderOutcome, setOrderOutcome] = useState("");
  const allQuotes = [...storedQuotes.map((quote) => toBuyerQuoteView(quote, orders)), ...quotationRows];
  const quotes = filter === "All quotes"
    ? allQuotes
    : filter === "New"
      ? allQuotes.filter((quote) => quote.status === "New quote")
      : allQuotes.filter((quote) => quote.status === filter);
  const selectedRows = allQuotes.filter((quote) => selected.includes(quote.id));
  const selectedRequestId = selectedRows.find((quote) => quote.quote)?.quote?.requestId;
  const canCompare = selectedRows.length >= 2 &&
    selectedRows.every((quote) => quote.quote && quote.quote.requestId === selectedRequestId);
  const beginOrderRequest = (quote: StoredQuote) => {
    setSelectedQuote(null);
    setComparisonQuotes(null);
    setOrderError("");
    setOrderQuote(quote);
  };
  const existingOrderForQuote = (quoteId: string) =>
    orders.find((order) => order.quoteId === quoteId && order.status !== "CANCELLED");
  const submitOrderRequest = async () => {
    if (!orderQuote || orderSaving) return;
    setOrderSaving(true);
    setOrderError("");
    try {
      const result = await onRequestOrder(orderQuote);
      setOrderQuote(null);
      setOrderOutcome(result.message);
    } catch (error) {
      console.error("[Orders] Failed to send order request:", error);
      setOrderError(error instanceof Error ? error.message : "The order request could not be saved.");
    } finally {
      setOrderSaving(false);
    }
  };
  return (
    <>
      <SectionHeading eyebrow="COMPARE YOUR OPTIONS" title="Received quotations" description="Review pricing, timelines and terms from your factory partners." />
      {quoteFeedError && <p className="request-storage-notice" role="status">{quoteFeedError}</p>}
      <div className="workspace-panel">
        <div className="table-toolbar"><div className="table-tabs">{["All quotes", "New", "Order requested", "Confirmed", "Shortlisted"].map((item) => <button className={filter === item ? "tab-active" : ""} key={item} onClick={() => setFilter(item)}>{item}{item === "All quotes" && <span>{allQuotes.length}</span>}{item === "New" && <span>{allQuotes.filter((quote) => quote.status === "New quote").length}</span>}</button>)}</div><button className="workspace-primary-button compact-button" disabled={!canCompare} onClick={() => setComparisonQuotes(selectedRows)}>Compare selected <ArrowRight size={14} /></button></div>
        {selected.length > 0 && !canCompare && <p className="factory-directory-notice">Select at least two real quotations for the same production request to compare them.</p>}
        <DataTable headers={["", "Factory", "Product", "Quoted price", "Delivery", "Status", ""]}>
          {quotes.map((quote) => <tr key={quote.id}><td><input aria-label={`Select ${quote.factory} quotation`} type="checkbox" disabled={!quote.quote || Boolean(selectedRequestId && quote.quote.requestId !== selectedRequestId)} checked={selected.includes(quote.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, quote.id] : current.filter((id) => id !== quote.id))} /></td><td><strong className="table-main">{quote.factory}</strong><span className="table-sub">{quote.location}{quote.quote && <><br />{quote.quote.factoryEmail}</>}</span></td><td>{quote.product}</td><td><strong>{quote.price}</strong></td><td>{quote.delivery}</td><td><StatusBadge tone={quote.tone}>{quote.status}</StatusBadge></td><td><ActionButton onClick={() => quote.quote ? setSelectedQuote(quote.quote) : onContact(`Quotation from ${quote.factory}`)}>Details</ActionButton></td></tr>)}
        </DataTable>
      </div>
      {selectedQuote && (() => {
        const activeOrder = existingOrderForQuote(selectedQuote.id);
        return (
          <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedQuote(null); }}>
            <section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="buyer-quote-title">
              <button className="modal-close" aria-label="Close quotation details" onClick={() => setSelectedQuote(null)}><X size={17} /></button>
              <span className="modal-icon"><FileText size={21} /></span>
              <h2 id="buyer-quote-title">Quotation from {selectedQuote.factoryName}</h2>
              <p>Request {selectedQuote.requestId} · {selectedQuote.createdAt ? new Date(selectedQuote.createdAt).toLocaleString() : "Submission date unavailable"}</p>
              <dl className="factory-profile-modal-details">
                <div><dt>Product</dt><dd>{selectedQuote.product}</dd></div>
                <div><dt>Quantity</dt><dd>{selectedQuote.quantity || "Not provided"}</dd></div>
                <div><dt>Price per unit</dt><dd>{selectedQuote.currency} {selectedQuote.pricePerUnit.toFixed(2)}</dd></div>
                <div><dt>Estimated lead time</dt><dd>{selectedQuote.leadTime}</dd></div>
                <div><dt>Factory location</dt><dd>{selectedQuote.factoryLocation || "Not provided"}</dd></div>
                <div><dt>Additional terms</dt><dd>{selectedQuote.terms || "No additional terms provided."}</dd></div>
              </dl>
              <div className="modal-actions">
                <button className="cancel-button" onClick={() => setSelectedQuote(null)}>Close</button>
                {onMessagePartner && (
                  <button
                    className="cancel-button"
                    onClick={() => {
                      const targetQuote = selectedQuote;
                      setSelectedQuote(null);
                      onMessagePartner({
                        name: targetQuote.factoryName,
                        partnerId: targetQuote.factoryId,
                        partnerEmail: targetQuote.factoryEmail,
                        partnerLocation: targetQuote.factoryLocation,
                        subject: `Quotation for ${targetQuote.product}`,
                      });
                    }}
                  >
                    <MessageSquare size={14} /> Message factory
                  </button>
                )}
                <button className="workspace-primary-button" disabled={Boolean(activeOrder)} onClick={() => beginOrderRequest(selectedQuote)}>{activeOrder?.status === "CONFIRMED" ? "Order confirmed" : activeOrder ? "Order request sent" : "Request order"} <ArrowRight size={14} /></button>
              </div>
            </section>
          </div>
        );
      })()}
      {comparisonQuotes && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setComparisonQuotes(null); }}>
          <section className="workspace-modal request-details-modal" role="dialog" aria-modal="true" aria-labelledby="quote-comparison-title">
            <button className="modal-close" aria-label="Close comparison" onClick={() => setComparisonQuotes(null)}><X size={17} /></button>
            <span className="modal-icon"><SlidersHorizontal size={21} /></span>
            <h2 id="quote-comparison-title">Compare factory quotations</h2>
            <p>These offers are for production request {comparisonQuotes[0]?.quote?.requestId}.</p>
            <DataTable headers={["Factory", "Unit price", "Quantity", "Estimated total", "Lead time", "Terms", ""]}>
              {comparisonQuotes.map((row) => {
                const quote = row.quote;
                if (!quote) return null;
                const quantity = Number(quote.quantity.replace(/[^\d]/g, ""));
                const total = Number.isFinite(quantity) && quantity > 0
                  ? `${quote.currency} ${(quantity * quote.pricePerUnit).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : "Not available";
                const activeOrder = existingOrderForQuote(quote.id);
                return (
                  <tr key={quote.id}>
                    <td><strong className="table-main">{quote.factoryName}</strong><span className="table-sub">{quote.factoryLocation || "Location not provided"}</span></td>
                    <td>{quote.currency} {quote.pricePerUnit.toFixed(2)}</td>
                    <td>{quote.quantity || "Not provided"}</td>
                    <td>{total}</td>
                    <td>{quote.leadTime}</td>
                    <td>{quote.terms || "No additional terms"}</td>
                    <td><button className="table-action table-action-primary" disabled={Boolean(activeOrder)} onClick={() => beginOrderRequest(quote)}>{activeOrder?.status === "CONFIRMED" ? "Confirmed" : activeOrder ? "Request sent" : "Request order"}</button></td>
                  </tr>
                );
              })}
            </DataTable>
            <div className="modal-actions"><button className="cancel-button" onClick={() => setComparisonQuotes(null)}>Close comparison</button></div>
          </section>
        </div>
      )}
      {orderQuote && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !orderSaving) setOrderQuote(null); }}>
          <section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="order-request-title">
            <button className="modal-close" aria-label="Close order request" onClick={() => !orderSaving && setOrderQuote(null)}><X size={17} /></button>
            <span className="modal-icon"><Package size={21} /></span>
            <h2 id="order-request-title">Send order request?</h2>
            <p>Send this offer to {orderQuote.factoryName} for factory confirmation.</p>
            <dl className="factory-profile-modal-details">
              <div><dt>Product</dt><dd>{orderQuote.product}</dd></div>
              <div><dt>Quantity</dt><dd>{orderQuote.quantity}</dd></div>
              <div><dt>Unit price</dt><dd>{orderQuote.currency} {orderQuote.pricePerUnit.toFixed(2)}</dd></div>
              <div><dt>Estimated total</dt><dd>{orderQuote.currency} {(Number(orderQuote.quantity.replace(/[^\d]/g, "")) * orderQuote.pricePerUnit).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>
              <div><dt>Estimated lead time</dt><dd>{orderQuote.leadTime}</dd></div>
            </dl>
            <p className="factory-directory-notice">This is an order request, not a confirmed order. The factory must confirm it. No payment is taken.</p>
            {orderError && <p className="field-error" role="alert">{orderError}</p>}
            <div className="modal-actions">
              <button className="cancel-button" disabled={orderSaving} onClick={() => setOrderQuote(null)}>Cancel</button>
              <button className="workspace-primary-button" disabled={orderSaving} onClick={() => void submitOrderRequest()}>{orderSaving ? "Sending request..." : "Send order request"} <ArrowRight size={14} /></button>
            </div>
          </section>
        </div>
      )}
      {orderOutcome && (
        <div className="workspace-modal-backdrop" role="presentation">
          <section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="order-request-sent-title">
            <span className="modal-icon"><CheckCircle2 size={21} /></span>
            <h2 id="order-request-sent-title">Order request sent</h2>
            <p>{orderOutcome}</p>
            <div className="modal-actions">
              <button className="cancel-button" onClick={() => setOrderOutcome("")}>Close</button>
              <button className="workspace-primary-button" onClick={() => { setOrderOutcome(""); onNavigate("My Orders"); }}>View My Orders <ArrowRight size={14} /></button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function OrdersPage({
  factory = false,
  onContact,
  orders,
  productionOverrides = {},
  onConfirmOrder,
  onRetryOrder,
  onMessagePartner,
  feedError,
}: {
  factory?: boolean;
  onContact: (title: string) => void;
  orders: DashboardOrder[];
  productionOverrides?: Record<string, ProductionLineOverride>;
  onConfirmOrder?: (orderId: string) => Promise<void>;
  onRetryOrder?: (orderId: string) => Promise<void>;
  onMessagePartner?: (target: ChatPartnerTarget) => void;
  feedError: string;
}) {
  const [filter, setFilter] = useState("All orders");
  const [selectedOrder, setSelectedOrder] = useState<DashboardOrder | null>(null);
  const [confirmingOrderId, setConfirmingOrderId] = useState("");
  const [retryingOrderId, setRetryingOrderId] = useState("");
  const [actionError, setActionError] = useState("");
  const liveRows = orders.map((order, idx) => {
    const snap = getOrderProductionSnapshot(order, productionOverrides, idx);
    return {
      id: order.id,
      company: factory ? order.buyerName : order.factoryName,
      product: order.product,
      stage: snap.stage,
      quantity: order.quantity,
      date: formatGarmentDate(order.targetDeliveryDate, "Not specified"),
      progress: snap.progress,
      status: snap.statusLabel,
      tone: snap.tone,
      order,
    };
  });
  const demoRows = orderRows.map((row, idx) => {
    const override = productionOverrides[row.id];
    const stage = override?.stage ?? DEFAULT_FLOOR_STAGES[idx % DEFAULT_FLOOR_STAGES.length];
    const progress = override ? override.progress : row.progress;
    const status = deriveProductionStatus(stage, progress, row.status);
    return {
      id: row.id,
      company: factory ? row.buyer : ({
        "ORD-2804": "Evergreen Apparel Ltd.",
        "ORD-2798": "Meridian Garments",
        "ORD-2786": "Thread & Loom Works",
        "ORD-2764": "Evergreen Apparel Ltd.",
      }[row.id] || "Factory"),
      product: row.product,
      stage,
      quantity: row.quantity,
      date: row.date,
      progress,
      status,
      tone: progress >= 95 ? "teal" : "blue",
      order: undefined,
    };
  });
  const allRows = [...liveRows, ...demoRows];
  const rows = allRows.filter((row) => filter === "All orders" ||
    (filter === "Awaiting factory confirmation" && row.status === "Awaiting factory confirmation") ||
    (filter === "Confirmed" && (row.status === "Confirmed" || row.order?.status === "CONFIRMED")) ||
    row.status === filter);
  const filterOptions = ["All orders", "Awaiting factory confirmation", "Confirmed", "In production", "Ready to ship", "Completed"];
  const confirmOrder = async (orderId: string) => {
    if (!onConfirmOrder || confirmingOrderId) return;
    setConfirmingOrderId(orderId);
    setActionError("");
    try {
      await onConfirmOrder(orderId);
    } catch (error) {
      console.error("[Orders] Failed to confirm order request:", error);
      setActionError(error instanceof Error ? error.message : "The order request could not be confirmed.");
    } finally {
      setConfirmingOrderId("");
    }
  };
  const retryOrder = async (orderId: string) => {
    if (!onRetryOrder || retryingOrderId) return;
    setRetryingOrderId(orderId);
    setActionError("");
    try {
      await onRetryOrder(orderId);
      setSelectedOrder(null);
    } catch (error) {
      console.error("[Orders] Failed to send the saved order request:", error);
      setActionError(error instanceof Error ? error.message : "The order request could not be sent.");
    } finally {
      setRetryingOrderId("");
    }
  };
  return (
    <>
      <SectionHeading eyebrow="PRODUCTION TRACKING" title={factory ? "Received orders" : "My orders"} description={factory ? "Keep every active production order on schedule." : "Follow your orders from production floor to delivery."} />
      {feedError && <p className="request-storage-notice" role="status">{feedError}</p>}
      {actionError && <p className="field-error" role="alert">{actionError}</p>}
      <div className="workspace-stats compact-stats">
        <article className="workspace-stat-card"><span className="stat-label">Order requests</span><div className="stat-value-line"><strong>{orders.length}</strong></div><span className="stat-card-note">Tracked in this workspace</span></article>
        <article className="workspace-stat-card"><span className="stat-label">Awaiting confirmation</span><div className="stat-value-line"><strong>{orders.filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION").length}</strong></div><span className="stat-card-note">Needs factory response</span></article>
        <article className="workspace-stat-card"><span className="stat-label">Confirmed</span><div className="stat-value-line"><strong>{orders.filter((order) => order.status === "CONFIRMED").length}</strong></div><span className="stat-card-note">Agreed with the factory</span></article>
        <article className="workspace-stat-card"><span className="stat-label">Cancelled</span><div className="stat-value-line"><strong>{orders.filter((order) => order.status === "CANCELLED").length}</strong></div><span className="stat-card-note">No active production</span></article>
      </div>
      {orders.length === 0 && <p className="request-storage-notice" role="status">{factory ? "Order requests from buyers will appear here after they choose one of your quotations." : "After you send an order request, track factory confirmation here."}</p>}
      <div className="workspace-panel"><div className="table-toolbar"><div className="table-tabs">{filterOptions.map((item) => <button className={filter === item ? "tab-active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div><button className="toolbar-filter"><Filter size={14} /> Filter</button></div>
        <DataTable headers={["Order", factory ? "Buyer" : "Factory", "Product", "Quantity", "Delivery date", "Progress", "Status", ""]}>
          {rows.map((row) => <tr key={row.id}><td><strong className="table-main">{row.id}</strong>{row.order && <span className="table-sub">{row.order.requestId}</span>}</td><td>{row.company}</td><td><strong className="table-main">{row.product}</strong><span className="table-sub">{row.stage}</span></td><td>{row.quantity}</td><td>{row.date}</td><td><div className="table-progress"><div><span style={{ width: `${row.progress}%` }} /></div>{row.progress}%</div></td><td><StatusBadge tone={row.tone}>{row.status}</StatusBadge></td><td>{row.order && factory && row.order.status === "PENDING_FACTORY_CONFIRMATION" ? <ActionButton variant="primary" onClick={() => { if (row.order) void confirmOrder(row.order.id); }}>{confirmingOrderId === row.order?.id ? "Confirming..." : "Confirm order"}</ActionButton> : <ActionButton onClick={() => row.order ? setSelectedOrder(row.order) : onContact(row.id)}>Details</ActionButton>}</td></tr>)}
        </DataTable>
      </div>
      {selectedOrder && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedOrder(null); }}>
          <section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="order-details-title">
            <button className="modal-close" aria-label="Close order details" onClick={() => setSelectedOrder(null)}><X size={17} /></button>
            <span className="modal-icon"><Package size={21} /></span>
            <h2 id="order-details-title">Order request {selectedOrder.id}</h2>
            <p>{selectedOrder.product} · Request {selectedOrder.requestId}</p>
            {(() => {
              const selectedSnap = getOrderProductionSnapshot(selectedOrder, productionOverrides, 0);
              return (
                <dl className="factory-profile-modal-details">
                  <div><dt>{factory ? "Buyer" : "Factory"}</dt><dd>{factory ? selectedOrder.buyerName : selectedOrder.factoryName}</dd></div>
                  <div><dt>Quantity</dt><dd>{selectedOrder.quantity}</dd></div>
                  <div><dt>Price per unit</dt><dd>{selectedOrder.currency} {selectedOrder.pricePerUnit.toFixed(2)}</dd></div>
                  <div><dt>Estimated total</dt><dd>{selectedOrder.currency} {(Number(selectedOrder.quantity.replace(/[^\d]/g, "")) * selectedOrder.pricePerUnit).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd></div>
                  <div><dt>Delivery date</dt><dd>{formatGarmentDate(selectedOrder.targetDeliveryDate, "Not specified")}</dd></div>
                  <div><dt>Status</dt><dd>{selectedSnap.statusLabel}</dd></div>
                  <div><dt>Production stage</dt><dd>{selectedSnap.stage} ({selectedSnap.progress}%)</dd></div>
                  {selectedSnap.note && <div><dt>Factory floor notes</dt><dd>{selectedSnap.note}</dd></div>}
                  <div><dt>Terms</dt><dd>{selectedOrder.terms || "No additional terms"}</dd></div>
                </dl>
              );
            })()}
            <div className="modal-actions">
              {!factory && !selectedOrder.isOnline && onRetryOrder && selectedOrder.status === "PENDING_FACTORY_CONFIRMATION" && (
                <button className="cancel-button" disabled={retryingOrderId === selectedOrder.id} onClick={() => void retryOrder(selectedOrder.id)}>
                  {retryingOrderId === selectedOrder.id ? "Syncing..." : "Sync online"}
                </button>
              )}
              {onMessagePartner && (
                <button
                  className="cancel-button"
                  onClick={() => {
                    const orderRef = selectedOrder;
                    setSelectedOrder(null);
                    onMessagePartner({
                      name: factory ? orderRef.buyerName : orderRef.factoryName,
                      partnerId: factory ? orderRef.buyerId : orderRef.factoryId,
                      partnerEmail: factory ? orderRef.buyerEmail : orderRef.factoryEmail,
                      subject: `Order ${orderRef.id} · ${orderRef.product}`,
                    });
                  }}
                >
                  <MessageSquare size={14} /> {factory ? "Message buyer" : "Message factory"}
                </button>
              )}
              <button className="workspace-primary-button" onClick={() => setSelectedOrder(null)}>Close</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function FactoryRequests({
  onViewOpportunity,
  onQuoteOpportunity,
  requests,
  requestFeedError,
}: {
  onViewOpportunity: (request: FactoryOpportunity) => void;
  onQuoteOpportunity: (request: FactoryOpportunity) => void;
  requests: FactoryOpportunity[];
  requestFeedError: string;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All opportunities");
  const matchesFilter = (row: FactoryOpportunity) =>
    `${row.product} ${row.buyer} ${row.id}`.toLowerCase().includes(search.toLowerCase()) &&
    (filter === "All opportunities" ||
      (filter === "AI matched" && typeof row.match === "number" && row.match >= 94) ||
      (filter === "Saved" && typeof row.match === "number" && row.match >= 98));
  const rows = [...requests, ...buyerRequests].filter((row) =>
    matchesFilter(row),
  );
  return (
    <>
      <SectionHeading eyebrow="FIND YOUR NEXT ORDER" title="Production requests" description="Buyer requests matched to your factory profile and available capacity." />
      {requestFeedError && <div className="request-storage-notice" role="status">{requestFeedError}</div>}
      <div className="workspace-panel">
        <div className="table-toolbar"><label className="table-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search requests..." /></label><div className="table-tabs">{["All opportunities", "AI matched", "Saved"].map((item) => <button className={filter === item ? "tab-active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div><button className="toolbar-filter"><Filter size={14} /> Filter</button></div>
        <BuyerRequestTable
          rows={rows}
          onView={onViewOpportunity}
          onQuote={onQuoteOpportunity}
        />
      </div>
    </>
  );
}

function FactoryQuotations({
  onContact,
  quotes: storedQuotes,
  orders,
  quoteFeedError,
}: {
  onContact: (title: string) => void;
  quotes: StoredQuote[];
  orders: DashboardOrder[];
  quoteFeedError: string;
}) {
  const [filter, setFilter] = useState("All quotations");
  const allQuotes = [
    ...storedQuotes.map((quote) => {
      const matchingOrder = orders.find((order) => order.quoteId === quote.id && order.status !== "CANCELLED");
      const status = matchingOrder?.status === "CONFIRMED"
        ? "Confirmed"
        : matchingOrder?.status === "PENDING_FACTORY_CONFIRMATION"
          ? "Order requested"
          : "Awaiting response";
      const tone = matchingOrder?.status === "CONFIRMED"
        ? "teal"
        : matchingOrder?.status === "PENDING_FACTORY_CONFIRMATION"
          ? "blue"
          : "amber";
      return {
        id: quote.id,
        buyer: quote.buyerName || quote.buyerEmail || "Buyer",
        product: quote.product,
        price: `${quote.currency} ${quote.pricePerUnit.toFixed(2)} / unit`,
        delivery: quote.leadTime,
        status,
        tone,
        requestId: quote.requestId,
        createdAt: quote.createdAt,
      };
    }),
    ...quotationsFactory.map((quote, index) => ({ ...quote, id: `demo-${index}`, requestId: "", createdAt: "" })),
  ];
  const quotes = filter === "All quotations" ? allQuotes : allQuotes.filter((quote) => quote.status === filter);
  return (
    <>
      <SectionHeading eyebrow="YOUR ACTIVE OFFERS" title="My quotations" description="Track the quotes you have shared with prospective buyers." />
      {quoteFeedError && <p className="request-storage-notice" role="status">{quoteFeedError}</p>}
      <div className="workspace-panel">
        <div className="table-toolbar"><div className="table-tabs">{["All quotations", "Awaiting response", "Order requested", "Confirmed", "Shortlisted", "Negotiating"].map((item) => <button className={filter === item ? "tab-active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div><button className="toolbar-filter"><Filter size={14} /> Filter</button></div>
        <DataTable headers={["Buyer", "Product", "Quoted price", "Delivery time", "Sent", "Status", ""]}>
          {quotes.map((quote) => <tr key={quote.id}><td><strong className="table-main">{quote.buyer}</strong><span className="table-sub">{quote.requestId ? quote.requestId : "Demo quotation"}</span></td><td>{quote.product}</td><td><strong>{quote.price}</strong></td><td>{quote.delivery}</td><td>{quote.createdAt ? new Date(quote.createdAt).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }) : "Demo"}</td><td><StatusBadge tone={quote.tone}>{quote.status}</StatusBadge></td><td><ActionButton onClick={() => onContact(quote.requestId ? `Quotation for ${quote.requestId}` : quote.buyer)}>Details</ActionButton></td></tr>)}
        </DataTable>
      </div>
    </>
  );
}

type ProductCapacityRow = {
  name: string;
  allocated: number;
  booked: number;
  pending: number;
  free: number;
  pct: number;
};

function findMatchingProductCategory(
  order: DashboardOrder,
  categories: string[],
): string | null {
  const haystack = `${order.productType || ""} ${order.product || ""}`.toLowerCase();
  for (const category of categories) {
    const cleanCategory = category.toLowerCase();
    if (haystack.includes(cleanCategory)) return category;
    if (cleanCategory === "t-shirt" && (haystack.includes("tee") || haystack.includes("jersey"))) {
      return category;
    }
    if (cleanCategory === "polo shirt" && haystack.includes("polo")) {
      return category;
    }
    if (cleanCategory === "sweater" && haystack.includes("hoodie")) {
      return category;
    }
  }
  return null;
}

function computeProductWiseCapacity(
  factoryProfile: FactoryProfileDetails | undefined,
  totalCapacity: number,
  orders: DashboardOrder[],
): ProductCapacityRow[] {
  const baseCategories = factoryProfile?.products?.length
    ? [...new Set(factoryProfile.products.filter(Boolean))]
    : ["T-shirt", "Polo shirt", "Shirt", "Activewear"];

  const activeOrders = orders.filter((order) => order.status !== "CANCELLED");
  const hasUnmatchedOrders = activeOrders.some(
    (order) => !findMatchingProductCategory(order, baseCategories),
  );
  const categories = hasUnmatchedOrders && !baseCategories.includes("Other / Custom")
    ? [...baseCategories, "Other / Custom"]
    : baseCategories;

  const baseShare = Math.floor(totalCapacity / categories.length);
  const remainder = totalCapacity - baseShare * categories.length;

  return categories.map((category, index) => {
    const allocated = baseShare + (index < remainder ? 1 : 0);
    const matchingOrders = activeOrders.filter((order) => {
      const matched = findMatchingProductCategory(order, baseCategories);
      return matched ? matched === category : category === "Other / Custom";
    });
    const booked = matchingOrders
      .filter((order) => order.status === "CONFIRMED")
      .reduce((sum, order) => sum + parseOrderUnits(order.quantity), 0);
    const pending = matchingOrders
      .filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION")
      .reduce((sum, order) => sum + parseOrderUnits(order.quantity), 0);
    const free = Math.max(allocated - booked, 0);
    const pct = allocated > 0 ? Math.min(100, Math.round((booked / allocated) * 100)) : 0;
    return {
      name: category,
      allocated,
      booked,
      pending,
      free,
      pct,
    };
  });
}

function parseOrderDeliveryDate(rawDate: string): Date | null {
  if (!rawDate || rawDate === "Not specified") return null;
  const parsed = new Date(rawDate);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function CapacityManagement({
  onContact,
  onNavigate,
  factoryProfile,
  orders,
  onSaveFactoryProfile,
}: {
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  factoryProfile?: FactoryProfileDetails;
  orders: DashboardOrder[];
  onSaveFactoryProfile?: (profile: FactoryProfileDetails) => Promise<string>;
}) {
  const {
    totalCapacity: capacity,
    bookedUnits: booked,
    availableUnits: available,
    bookedPct,
    availablePct,
    confirmedOrders,
    pendingOrders,
  } = computeFactoryCapacityMetrics(factoryProfile, orders);
  const productLines = computeProductWiseCapacity(factoryProfile, capacity, orders);

  const [editing, setEditing] = useState(false);
  const [input, setInput] = useState(String(capacity));
  const [saving, setSaving] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);

  const today = new Date();
  const calendarMonth = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
  const monthLabel = calendarMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const shortMonth = calendarMonth.toLocaleDateString("en-US", { month: "short" });
  const daysInMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();

  const weekRanges = [
    { label: "Week 1", start: 1, end: 7 },
    { label: "Week 2", start: 8, end: 14 },
    { label: "Week 3", start: 15, end: 21 },
    { label: "Week 4", start: 22, end: daysInMonth },
  ];
  const weeklyTarget = Math.max(1, Math.round(capacity / 4));
  const weekSlots = weekRanges.map((range, index) => {
    const isCurrentWeek =
      monthOffset === 0 && today.getDate() >= range.start && today.getDate() <= range.end;
    const dueOrders = orders.filter((order) => {
      if (order.status === "CANCELLED") return false;
      const due = parseOrderDeliveryDate(order.targetDeliveryDate);
      if (!due) return false;
      return (
        due.getFullYear() === calendarMonth.getFullYear() &&
        due.getMonth() === calendarMonth.getMonth() &&
        due.getDate() >= range.start &&
        due.getDate() <= range.end
      );
    });
    const confirmedInWeek = dueOrders.filter((order) => order.status === "CONFIRMED");
    const bookedInWeek = confirmedInWeek.reduce((sum, order) => sum + parseOrderUnits(order.quantity), 0);
    const pendingInWeek = dueOrders
      .filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION")
      .reduce((sum, order) => sum + parseOrderUnits(order.quantity), 0);
    const slotCapacity = index === 3 ? Math.max(1, capacity - weeklyTarget * 3) : weeklyTarget;
    const slotPct = Math.min(100, Math.round((bookedInWeek / slotCapacity) * 100));
    const slotTone = slotPct >= 90 ? "amber" : slotPct > 0 ? "blue" : "teal";
    const slotStatus = slotPct >= 100 ? "Full" : slotPct >= 70 ? "Busy" : slotPct > 0 ? "Partial" : "Open";
    return {
      ...range,
      dateText: `${shortMonth} ${range.start}–${range.end}`,
      isCurrentWeek,
      dueOrdersCount: dueOrders.length,
      confirmedInWeekCount: confirmedInWeek.length,
      bookedInWeek,
      pendingInWeek,
      freeInWeek: Math.max(slotCapacity - bookedInWeek, 0),
      slotPct,
      slotTone,
      slotStatus,
    };
  });

  const availabilityStatus =
    available <= 0
      ? { label: "At full capacity", tone: "amber", summary: "All monthly production capacity is currently booked." }
      : bookedPct >= 75
        ? { label: "Limited capacity", tone: "amber", summary: `${available.toLocaleString()} pcs left (${availablePct}% open for new orders).` }
        : { label: "Open for orders", tone: "teal", summary: `${available.toLocaleString()} pcs available (${availablePct}% ready across lines).` };

  async function saveUpdatedCapacity() {
    if (saving) return;
    const nextCapacity = Math.max(booked, Number(input) || booked);
    if (factoryProfile && onSaveFactoryProfile) {
      setSaving(true);
      try {
        await onSaveFactoryProfile({ ...factoryProfile, monthlyCapacity: nextCapacity });
      } finally {
        setSaving(false);
      }
    }
    setEditing(false);
    onContact("Capacity updated");
  }

  return (
    <>
      <SectionHeading eyebrow="PLAN YOUR PRODUCTION" title="Available capacity" description="Keep your production availability current so buyers can find the right fit." action={editing ? undefined : "Update capacity"} onAction={() => { setEditing(true); setInput(String(capacity)); }} />
      <div className="capacity-kpi-grid">
        <article className="capacity-kpi"><span>Total monthly capacity</span><strong>{capacity.toLocaleString()} <small>pcs</small></strong><div><Factory size={14} /> Across {productLines.length} product categories</div></article>
        <article className="capacity-kpi"><span>Already booked</span><strong>{booked.toLocaleString()} <small>pcs</small></strong><div><Package size={14} /> {confirmedOrders.length} confirmed {confirmedOrders.length === 1 ? "order" : "orders"}</div></article>
        <article className="capacity-kpi capacity-kpi-teal"><span>Available capacity</span><strong>{Math.max(available, 0).toLocaleString()} <small>pcs</small></strong><div><CheckCircle2 size={14} /> {availablePct}% open for new opportunities</div></article>
      </div>
      {editing && <div className="capacity-edit workspace-panel"><label className="workspace-field"><span>Monthly capacity (pieces)</span><input type="number" min={booked} value={input} onChange={(event) => setInput(event.target.value)} /></label><button className="workspace-primary-button" disabled={saving} onClick={() => void saveUpdatedCapacity()}>{saving ? "Saving..." : <>Save capacity <Check size={15} /></>}</button><button className="cancel-button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button></div>}
      <div className="workspace-two-col capacity-detail-grid">
        <section className="workspace-panel">
          <SectionHeading title="Product-wise capacity" description="Monthly capacity and confirmed orders broken down by product category." action="Edit products" onAction={() => onNavigate("Capabilities")} />
          {productLines.map((line) => (
            <div className="capacity-line" key={line.name}>
              <div>
                <strong>{line.name}</strong>
                <span>{line.allocated.toLocaleString()} pcs total · {line.free.toLocaleString()} pcs free</span>
              </div>
              <ProgressBar
                value={line.pct}
                label={`${line.booked.toLocaleString()} pcs booked${line.pending > 0 ? ` (${line.pending.toLocaleString()} awaiting confirmation)` : ""}`}
              />
            </div>
          ))}
        </section>
        <section className="workspace-panel">
          <SectionHeading title="Production availability" description="Weekly booking capacity and scheduled order deliveries." action="View orders" onAction={() => onNavigate("Received Orders")} />
          <div className="availability-status-box">
            <div>
              <StatusBadge tone={availabilityStatus.tone}>{availabilityStatus.label}</StatusBadge>
              <p>{availabilityStatus.summary}</p>
            </div>
            {pendingOrders.length > 0 && (
              <button type="button" className="workspace-text-action" onClick={() => onNavigate("Received Orders")}>
                {pendingOrders.length} pending confirmation <ArrowRight size={14} />
              </button>
            )}
          </div>
          <div className="calendar-head">
            <button aria-label="Previous month" onClick={() => setMonthOffset((current) => current - 1)}><ChevronLeft size={17} /></button>
            <strong>{monthLabel}</strong>
            <button aria-label="Next month" onClick={() => setMonthOffset((current) => current + 1)}><ChevronRight size={17} /></button>
          </div>
          <div className="availability-week-list">
            {weekSlots.map((slot) => (
              <div className={`availability-week-row ${slot.isCurrentWeek ? "availability-week-current" : ""}`} key={slot.label}>
                <div className="availability-week-head">
                  <div>
                    <strong>{slot.label} · {slot.dateText}</strong>
                    {slot.isCurrentWeek && <span className="availability-current-pill">This week</span>}
                  </div>
                  <StatusBadge tone={slot.slotTone}>{slot.slotStatus}</StatusBadge>
                </div>
                <p className="availability-week-meta">
                  {slot.confirmedInWeekCount > 0
                    ? `${slot.confirmedInWeekCount} confirmed (${slot.bookedInWeek.toLocaleString()} pcs) · ${slot.freeInWeek.toLocaleString()} pcs free`
                    : slot.pendingInWeek > 0
                      ? `${slot.pendingInWeek.toLocaleString()} pcs awaiting confirmation · ${slot.freeInWeek.toLocaleString()} pcs free`
                      : `No orders due · ${slot.freeInWeek.toLocaleString()} pcs open`}
                </p>
                <div className="availability-week-bar"><span style={{ width: `${slot.slotPct}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

type FactoryEditFocus = "general" | "capacity" | "moq" | "processes" | "products" | "contact";

function FactoryProfile({
  profile,
  onSave,
}: {
  profile: FactoryProfileDetails;
  onSave: (profile: FactoryProfileDetails) => Promise<string>;
}) {
  const [editing, setEditing] = useState(false);
  const [editFocusTarget, setEditFocusTarget] = useState<FactoryEditFocus | null>(null);
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [coverSaving, setCoverSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const bannerCoverInputRef = useRef<HTMLInputElement | null>(null);
  const editorCoverInputRef = useRef<HTMLInputElement | null>(null);
  const capacityInputRef = useRef<HTMLInputElement | null>(null);
  const moqInputRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);
  const processesGroupRef = useRef<HTMLDivElement | null>(null);
  const productsGroupRef = useRef<HTMLDivElement | null>(null);

  function openEditModal(target: FactoryEditFocus = "general") {
    setDraft(profile);
    setSaveError("");
    setEditFocusTarget(target);
    setEditing(true);
  }

  function closeEditModal() {
    if (saving) return;
    setDraft(profile);
    setSaveError("");
    setEditFocusTarget(null);
    setEditing(false);
  }

  useEffect(() => {
    if (!editing || !editFocusTarget) return;
    const frameId = requestAnimationFrame(() => {
      if (editFocusTarget === "moq") {
        moqInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        moqInputRef.current?.focus();
      } else if (editFocusTarget === "capacity") {
        capacityInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        capacityInputRef.current?.focus();
      } else if (editFocusTarget === "contact") {
        phoneInputRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
        phoneInputRef.current?.focus();
      } else if (editFocusTarget === "processes") {
        processesGroupRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      } else if (editFocusTarget === "products") {
        productsGroupRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    });
    return () => cancelAnimationFrame(frameId);
  }, [editing, editFocusTarget]);

  useEffect(() => {
    if (!editing) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !saving) {
        setDraft(profile);
        setSaveError("");
        setEditFocusTarget(null);
        setEditing(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing, saving, profile]);

  function updateField<K extends keyof FactoryProfileDetails>(field: K, value: FactoryProfileDetails[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
    setSaveMessage("");
  }

  function toggleSelection(field: "processes" | "products", value: string) {
    updateField(
      field,
      draft[field].includes(value)
        ? draft[field].filter((item) => item !== value)
        : [...draft[field], value],
    );
  }

  async function handleBannerCoverSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || coverSaving) return;

    setCoverSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      const coverDataUrl = await compressCoverImage(file);
      const nextProfile: FactoryProfileDetails = { ...profile, coverPhotoURL: coverDataUrl };
      const message = await onSave(nextProfile);
      setDraft(nextProfile);
      setSaveMessage(message);
    } catch (error) {
      console.error("[Factory profile] Failed to update background photo:", error);
      setSaveError(error instanceof Error ? error.message : "Could not update the background photo.");
    } finally {
      setCoverSaving(false);
    }
  }

  async function handleRemoveBannerCover() {
    if (coverSaving) return;
    setCoverSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      const nextProfile: FactoryProfileDetails = { ...profile, coverPhotoURL: "" };
      const message = await onSave(nextProfile);
      setDraft(nextProfile);
      setSaveMessage(message);
    } catch (error) {
      console.error("[Factory profile] Failed to remove background photo:", error);
      setSaveError(error instanceof Error ? error.message : "Could not remove the background photo.");
    } finally {
      setCoverSaving(false);
    }
  }

  async function handleEditorCoverSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setSaveError("");
    try {
      const coverDataUrl = await compressCoverImage(file);
      updateField("coverPhotoURL", coverDataUrl);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not load the selected background photo.");
    }
  }

  async function submitProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setSaving(true);
    setSaveError("");
    try {
      const message = await onSave(draft);
      setSaveMessage(message);
      setEditFocusTarget(null);
      setEditing(false);
    } catch (error) {
      console.error("[Factory profile] Failed to save profile:", error);
      setSaveError(error instanceof Error ? error.message : "The factory profile could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const location = [profile.city, profile.country].filter(Boolean).join(", ") || "Location not provided";
  const companyInitials = profile.companyName.trim().slice(0, 2).toUpperCase() || "FC";
  const websiteUrl = profile.website && /^https?:\/\//i.test(profile.website)
    ? profile.website
    : profile.website ? `https://${profile.website}` : "";
  const hasCustomCover = Boolean(profile.coverPhotoURL?.trim());
  const hasDraftCover = Boolean(draft.coverPhotoURL?.trim());

  const completenessItems: { key: string; label: string; done: boolean; target: FactoryEditFocus }[] = [
    { key: "companyName", label: "Factory name", done: Boolean(profile.companyName.trim()), target: "general" },
    { key: "fullName", label: "Representative name", done: Boolean(profile.fullName.trim()), target: "general" },
    { key: "location", label: "Factory location", done: Boolean(profile.country.trim() || profile.city.trim()), target: "general" },
    { key: "phone", label: "Contact number", done: Boolean(profile.phone.trim()), target: "contact" },
    { key: "monthlyCapacity", label: "Monthly capacity", done: profile.monthlyCapacity > 0, target: "capacity" },
    { key: "moq", label: "Minimum order quantity", done: profile.moq > 0, target: "moq" },
    { key: "processes", label: "Production processes", done: profile.processes.length > 0, target: "processes" },
    { key: "products", label: "Product categories", done: profile.products.length > 0, target: "products" },
  ];
  const completedCount = completenessItems.filter((item) => item.done).length;
  const completenessPercent = Math.round((completedCount / completenessItems.length) * 100);
  const missingItems = completenessItems.filter((item) => !item.done);

  return (
    <>
      <SectionHeading
        eyebrow="YOUR BUSINESS PRESENCE"
        title="Factory profile"
        description="Review and update the company and production details you provided during registration."
        action="Edit profile"
        onAction={() => openEditModal("general")}
      />
      {saveMessage && <div className="profile-save-message" role="status"><CheckCircle2 size={16} />{saveMessage}</div>}
      {!editing && saveError && <div className="profile-edit-error" role="alert">{saveError}</div>}

      <section className="workspace-panel profile-banner factory-profile-banner">
        <div className="profile-cover">
          {hasCustomCover && (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={profile.coverPhotoURL} alt={`${profile.companyName || "Factory"} background`} className="profile-cover-img" />
              <div className="profile-cover-overlay" />
            </>
          )}
          <input
            ref={bannerCoverInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only-file"
            onChange={(event) => void handleBannerCoverSelected(event)}
          />
          <div className="profile-cover-actions">
            <button
              type="button"
              className="profile-cover-btn"
              disabled={coverSaving}
              onClick={() => bannerCoverInputRef.current?.click()}
            >
              {hasCustomCover ? <><Camera size={13} /> {coverSaving ? "Saving..." : "Edit background photo"}</> : <><ImagePlus size={13} /> {coverSaving ? "Saving..." : "Add background photo"}</>}
            </button>
            {hasCustomCover && (
              <button
                type="button"
                className="profile-cover-btn profile-cover-btn-remove"
                disabled={coverSaving}
                onClick={() => void handleRemoveBannerCover()}
                aria-label="Remove background photo"
              >
                <Trash2 size={13} /> Remove
              </button>
            )}
          </div>
        </div>
        <div className="profile-main-info">
          <div className="factory-logo">{companyInitials}</div>
          <div className="profile-title">
            <div><h2>{profile.companyName || "Factory name not provided"}</h2><p><span>⌖</span> {location}</p></div>
            <StatusBadge tone="amber">Not yet verified</StatusBadge>
          </div>
        </div>
        <p className="profile-description">Factory profile information provided by {profile.fullName || "your account"}.</p>

        <div className="profile-completeness-bar" aria-label="Profile completeness">
          <div className="profile-completeness-top">
            <div className="profile-completeness-meta">
              <span className="profile-completeness-label">
                <Sparkles size={14} /> Profile Completeness
              </span>
              <strong className={completenessPercent === 100 ? "completeness-done" : "completeness-pending"}>
                {completenessPercent}%
              </strong>
              <span className="profile-completeness-count">
                ({completedCount}/{completenessItems.length} verification details)
              </span>
            </div>
            <div className="profile-completeness-track" role="progressbar" aria-valuenow={completenessPercent} aria-valuemin={0} aria-valuemax={100}>
              <span
                className={completenessPercent === 100 ? "completeness-fill-done" : "completeness-fill-pending"}
                style={{ width: `${completenessPercent}%` }}
              />
            </div>
          </div>
          {missingItems.length > 0 ? (
            <div className="profile-completeness-missing">
              <span>Missing before verification:</span>
              {missingItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="profile-completeness-chip"
                  onClick={() => openEditModal(item.target)}
                >
                  <Plus size={12} /> {item.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="profile-completeness-ready">
              <CheckCircle2 size={14} /> All core factory profile details are complete and ready for verification.
            </div>
          )}
        </div>

        <div className="profile-quick-stats">
          <span>
            <strong>
              {profile.monthlyCapacity > 0 ? (
                `${profile.monthlyCapacity.toLocaleString()} pcs`
              ) : (
                <button type="button" className="profile-add-link" onClick={() => openEditModal("capacity")}>
                  <Plus size={13} /> Add capacity
                </button>
              )}
            </strong>
            <small>Monthly capacity</small>
          </span>
          <span>
            <strong>
              {profile.moq > 0 ? (
                `${profile.moq.toLocaleString()} pcs`
              ) : (
                <button type="button" className="profile-add-link" onClick={() => openEditModal("moq")}>
                  <Plus size={13} /> Add MOQ
                </button>
              )}
            </strong>
            <small>Minimum order quantity</small>
          </span>
          <span>
            <strong>
              {profile.processes.length > 0 ? (
                profile.processes.length
              ) : (
                <button type="button" className="profile-add-link" onClick={() => openEditModal("processes")}>
                  <Plus size={13} /> Add processes
                </button>
              )}
            </strong>
            <small>Production processes</small>
          </span>
          <span>
            <strong>
              {profile.products.length > 0 ? (
                profile.products.length
              ) : (
                <button type="button" className="profile-add-link" onClick={() => openEditModal("products")}>
                  <Plus size={13} /> Add categories
                </button>
              )}
            </strong>
            <small>Product categories</small>
          </span>
        </div>
      </section>

      <div className="workspace-two-col">
        <section className="workspace-panel">
          <SectionHeading title="Manufacturing capabilities" action="Edit" onAction={() => openEditModal("processes")} />
          <h4 className="profile-subhead">Processes</h4>
          <div className="factory-tags profile-tags">
            {profile.processes.length ? (
              profile.processes.map((item) => <span key={item}>{item}</span>)
            ) : (
              <button type="button" className="profile-add-pill" onClick={() => openEditModal("processes")}>
                <Plus size={13} /> Add processes
              </button>
            )}
          </div>
          <h4 className="profile-subhead">Product categories</h4>
          <div className="factory-tags profile-tags">
            {profile.products.length ? (
              profile.products.map((item) => <span key={item}>{item}</span>)
            ) : (
              <button type="button" className="profile-add-pill" onClick={() => openEditModal("products")}>
                <Plus size={13} /> Add product categories
              </button>
            )}
          </div>
        </section>
        <section className="workspace-panel">
          <SectionHeading title="Contact information" action="Edit" onAction={() => openEditModal("contact")} />
          <div className="contact-detail"><Building2 size={16} /><span><b>Factory location</b><small>{location}</small></span></div>
          <div className="contact-detail"><Mail size={16} /><span><b>Business email</b><small>{profile.email || "Not provided"}</small></span></div>
          <div className="contact-detail">
            <MessageSquare size={16} />
            <span>
              <b>Contact number</b>
              <small>
                {profile.phone || (
                  <button type="button" className="profile-add-inline" onClick={() => openEditModal("contact")}>
                    <Plus size={12} /> Add contact number
                  </button>
                )}
              </small>
            </span>
          </div>
          <div className="contact-detail">
            <ArrowUpRight size={16} />
            <span>
              <b>Factory website</b>
              <small>
                {websiteUrl ? (
                  <a href={websiteUrl} target="_blank" rel="noreferrer">{profile.website}</a>
                ) : (
                  <button type="button" className="profile-add-inline" onClick={() => openEditModal("contact")}>
                    <Plus size={12} /> Add website
                  </button>
                )}
              </small>
            </span>
          </div>
        </section>
      </div>

      {editing && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) closeEditModal();
          }}
        >
          <section
            className="workspace-modal factory-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-factory-profile-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close edit factory profile modal"
              disabled={saving}
              onClick={closeEditModal}
            >
              <X size={16} />
            </button>
            <div className="factory-edit-modal-header">
              <div className="modal-icon"><Factory size={19} /></div>
              <div>
                <h2 id="edit-factory-profile-title">Edit factory profile</h2>
                <p>Complete missing production details so your facility qualifies for verification.</p>
              </div>
            </div>

            <form className="factory-profile-editor factory-edit-modal-form" onSubmit={submitProfile}>
              <div className="request-form-section"><span className="form-step-number">01</span><div><h3>Background photo &amp; identity</h3><p>Add or update the cover background photo shown on your factory profile and buyer marketplace card.</p></div></div>
              <div className="factory-cover-editor">
                <div className="factory-cover-preview">
                  {hasDraftCover ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={draft.coverPhotoURL} alt={`${draft.companyName || "Factory"} background preview`} className="profile-cover-img" />
                      <div className="profile-cover-overlay" />
                    </>
                  ) : (
                    <div className="factory-cover-default-tag">Default factory banner</div>
                  )}
                </div>
                <div className="factory-cover-controls">
                  <input
                    ref={editorCoverInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="sr-only-file"
                    onChange={handleEditorCoverSelected}
                  />
                  <button type="button" className="cancel-button factory-cover-upload-btn" onClick={() => editorCoverInputRef.current?.click()}>
                    {hasDraftCover ? <><Camera size={14} /> Change background photo</> : <><ImagePlus size={14} /> Add background photo</>}
                  </button>
                  {hasDraftCover && (
                    <button type="button" className="factory-cover-remove-btn" onClick={() => updateField("coverPhotoURL", "")}>
                      <Trash2 size={14} /> Remove photo
                    </button>
                  )}
                </div>
              </div>
              <div className="request-form-section" style={{ marginTop: 22 }}><span className="form-step-number">02</span><div><h3>Factory and contact details</h3><p>Keep your registration information accurate for buyer discovery.</p></div></div>
              <div className="request-form-grid">
                <label className="workspace-field"><span>Owner / representative name *</span><input required value={draft.fullName} onChange={(event) => updateField("fullName", event.target.value)} /></label>
                <label className="workspace-field"><span>Company / factory name *</span><input required value={draft.companyName} onChange={(event) => updateField("companyName", event.target.value)} /></label>
                <label className="workspace-field"><span>Business email</span><input type="email" value={draft.email} readOnly /></label>
                <label className="workspace-field"><span>Contact phone</span><input ref={phoneInputRef} type="tel" value={draft.phone} onChange={(event) => updateField("phone", event.target.value)} placeholder="+880 1XXX-XXXXXX" /></label>
                <label className="workspace-field"><span>Country *</span><input required value={draft.country} onChange={(event) => updateField("country", event.target.value)} /></label>
                <label className="workspace-field"><span>City / industrial zone</span><input value={draft.city} onChange={(event) => updateField("city", event.target.value)} /></label>
                <label className="workspace-field"><span>Factory website</span><input type="url" value={draft.website} onChange={(event) => updateField("website", event.target.value)} placeholder="https://example.com" /></label>
                <label className={`workspace-field ${editFocusTarget === "capacity" ? "factory-field-highlight" : ""}`}><span>Monthly production capacity (pcs)</span><input ref={capacityInputRef} type="number" min="0" value={draft.monthlyCapacity || ""} onChange={(event) => updateField("monthlyCapacity", Number(event.target.value) || 0)} placeholder="e.g. 50000" /></label>
                <label className={`workspace-field ${editFocusTarget === "moq" ? "factory-field-highlight" : ""}`}><span>Minimum order quantity (pcs)</span><input ref={moqInputRef} type="number" min="0" value={draft.moq || ""} onChange={(event) => updateField("moq", Number(event.target.value) || 0)} placeholder="e.g. 500" /></label>
              </div>
              <div ref={processesGroupRef} className={`factory-profile-editor-group ${editFocusTarget === "processes" ? "factory-group-highlight" : ""}`}>
                <h4 className="profile-subhead">Production processes</h4>
                <div className="selectable-chips">
                  {processOptions.map((process) => <button type="button" className={draft.processes.includes(process) ? "chip-selected" : ""} key={process} onClick={() => toggleSelection("processes", process)}>{draft.processes.includes(process) && <Check size={13} />}{process}</button>)}
                </div>
              </div>
              <div ref={productsGroupRef} className={`factory-profile-editor-group ${editFocusTarget === "products" ? "factory-group-highlight" : ""}`}>
                <h4 className="profile-subhead">Product categories</h4>
                <div className="selectable-chips">
                  {factoryProductOptions.map((product) => <button type="button" className={draft.products.includes(product) ? "chip-selected" : ""} key={product} onClick={() => toggleSelection("products", product)}>{draft.products.includes(product) && <Check size={13} />}{product}</button>)}
                </div>
              </div>
              {saveError && <div className="profile-edit-error" role="alert">{saveError}</div>}
              <div className="request-form-footer">
                <span><ShieldCheck size={15} /> Changes update your factory profile and registration details.</span>
                <div className="factory-profile-form-actions">
                  <button type="button" className="cancel-button" disabled={saving} onClick={closeEditModal}>Cancel</button>
                  <button type="submit" className="workspace-primary-button" disabled={saving}>{saving ? "Saving profile..." : <>Save profile <Check size={15} /></>}</button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

function BuyerCompanyProfile({
  profile,
  onEdit,
}: {
  profile: BuyerProfileDetails;
  onEdit: () => void;
}) {
  const companyLogoText = (profile.companyName || profile.fullName || "MB").trim().slice(0, 2).toUpperCase();
  const websiteHref = profile.website
    ? /^https?:\/\//i.test(profile.website)
      ? profile.website
      : `https://${profile.website}`
    : "";

  return (
    <>
      <SectionHeading
        eyebrow="YOUR BRAND IDENTITY"
        title="Company profile"
        description="Keep your company information up to date for factory partners."
        action="Edit profile"
        onAction={onEdit}
      />
      <div className="workspace-two-col">
        <section className="workspace-panel profile-banner">
          <div className="profile-cover" />
          <div className="profile-main-info">
            <div className="factory-logo buyer-logo">
              {profile.photoURL ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={profile.photoURL} alt={profile.companyName || profile.fullName} className="buyer-logo-img" />
              ) : (
                companyLogoText
              )}
            </div>
          </div>
          <h2 className="company-profile-name">{profile.companyName || "My Brand"}</h2>
          <p className="profile-description">
            Registered buyer workspace managed by {profile.fullName || profile.email}. Connect with verified factories and share production briefs directly.
          </p>
          <div className="profile-detail-list">
            <span>Buyer type</span>
            <b>{profile.buyerType || "Clothing Brand"}</b>
            <span>Country</span>
            <b>{profile.country || "Not provided"}</b>
            <span>Website</span>
            <b>
              {websiteHref ? (
                <a href={websiteHref} target="_blank" rel="noreferrer" className="buyer-profile-link">
                  {profile.website}
                </a>
              ) : (
                "Not provided"
              )}
            </b>
          </div>
        </section>
        <section className="workspace-panel">
          <SectionHeading title="Account contact" />
          <div className="contact-detail">
            <Users size={16} />
            <span>
              <b>{profile.fullName || "Buyer account"}</b>
              <small>{profile.buyerType || "Brand Partner"}</small>
            </span>
          </div>
          <div className="contact-detail">
            <Mail size={16} />
            <span>
              <b>Email address</b>
              <small>{profile.email}</small>
            </span>
          </div>
          <div className="contact-detail">
            <MessageSquare size={16} />
            <span>
              <b>Phone number</b>
              <small>{profile.phone || "Not provided"}</small>
            </span>
          </div>
          <button className="outline-wide-button" onClick={onEdit}>
            Edit profile in Settings <ArrowRight size={14} />
          </button>
        </section>
      </div>
    </>
  );
}

function BuyerGenericPage({
  page,
  onContact,
  onNavigate,
  saved,
  onToggleSave,
  factories,
  onViewFactory,
  onMessagePartner,
  requests,
  quotes,
  orders,
  productionOverrides,
  onRequestOrder,
  onRetryOrder,
  quoteFeedError,
  orderFeedError,
  storageError,
  buyerProfile,
  onSaveBuyerProfile,
  buyerTheme,
  onChangeBuyerTheme,
  onResetBuyerAccount,
  onDeleteBuyerAccount,
  conversations,
  storedMessages,
  messageFeedError,
  onSendMessage,
  pendingChatTarget,
  onClearPendingChatTarget,
  readMessagesMap,
  onMarkConversationRead,
}: {
  page: string;
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  saved: string[];
  onToggleSave: (name: string) => void;
  factories: FactoryCard[];
  onViewFactory: (factory: FactoryCard) => void;
  onMessagePartner: (target: ChatPartnerTarget) => void;
  requests: BuyerRequestRow[];
  quotes: StoredQuote[];
  orders: DashboardOrder[];
  productionOverrides: Record<string, ProductionLineOverride>;
  onRequestOrder: (quote: StoredQuote) => Promise<RequestSubmissionResult>;
  onRetryOrder: (orderId: string) => Promise<void>;
  quoteFeedError: string;
  orderFeedError: string;
  storageError: string;
  buyerProfile?: BuyerProfileDetails;
  onSaveBuyerProfile?: (profile: BuyerProfileDetails) => Promise<string>;
  buyerTheme?: BuyerTheme;
  onChangeBuyerTheme?: (theme: BuyerTheme) => Promise<void> | void;
  onResetBuyerAccount?: () => Promise<string>;
  onDeleteBuyerAccount?: (password: string) => Promise<void>;
  conversations: ChatConversation[];
  storedMessages: StoredChatMessage[];
  messageFeedError: string;
  onSendMessage: (conversation: ChatConversation, text: string) => Promise<void>;
  pendingChatTarget: ChatPartnerTarget | null;
  onClearPendingChatTarget: () => void;
  readMessagesMap: Record<string, string>;
  onMarkConversationRead: (conversation: ChatConversation) => void;
}) {
  if (page === "Find Factories") return null;
  if (page === "Post Production Request") return null;
  if (page === "My Requests") return <BuyerRequestsPage requests={requests} storageError={storageError} onNewRequest={() => onNavigate("Post Production Request")} />;
  if (page === "Received Quotations") return <BuyerQuotations onContact={onContact} onNavigate={onNavigate} onRequestOrder={onRequestOrder} onMessagePartner={onMessagePartner} orders={orders} quotes={quotes} quoteFeedError={quoteFeedError} />;
  if (page === "My Orders") return <OrdersPage onContact={onContact} orders={orders} productionOverrides={productionOverrides} onRetryOrder={onRetryOrder} onMessagePartner={onMessagePartner} feedError={orderFeedError} />;
  if (page === "Saved Factories") {
    return (
      <>
        <SectionHeading eyebrow="YOUR SHORTLIST" title="Saved factories" description="Keep your favorite manufacturing partners close at hand." />
        {saved.length ? <div className="marketplace-grid">{factories.filter((factory) => saved.includes(factory.id)).map((factory) => <FactoryCardView key={factory.id} factory={factory} saved onSave={() => onToggleSave(factory.id)} onContact={() => onViewFactory(factory)} />)}</div> : <EmptyState title="No saved factories yet" description="Save a factory from the marketplace and it will appear here." action="Find factories" onAction={() => onNavigate("Find Factories")} />}
      </>
    );
  }
  if (page === "Company Profile" && buyerProfile) {
    return <BuyerCompanyProfile profile={buyerProfile} onEdit={() => onNavigate("Settings")} />;
  }
  if (page === "Settings" && buyerProfile && onSaveBuyerProfile && onChangeBuyerTheme && onResetBuyerAccount && onDeleteBuyerAccount) {
    return (
      <BuyerSettingsPage
        profile={buyerProfile}
        theme={buyerTheme ?? "default"}
        onSaveProfile={onSaveBuyerProfile}
        onChangeTheme={onChangeBuyerTheme}
        onResetAccount={onResetBuyerAccount}
        onDeleteAccount={onDeleteBuyerAccount}
      />
    );
  }
  return (
    <UtilityPage
      page={page}
      role="buyer"
      onContact={onContact}
      onNavigate={onNavigate}
      conversations={conversations}
      storedMessages={storedMessages}
      messageFeedError={messageFeedError}
      onSendMessage={onSendMessage}
      pendingChatTarget={pendingChatTarget}
      onClearPendingChatTarget={onClearPendingChatTarget}
      readMessagesMap={readMessagesMap}
      onMarkConversationRead={onMarkConversationRead}
    />
  );
}

function FactoryGenericPage({
  page,
  onContact,
  onNavigate,
  onViewOpportunity,
  onQuoteOpportunity,
  onMessagePartner,
  quotes,
  quoteFeedError,
  orders,
  productionOverrides,
  orderFeedError,
  onConfirmOrder,
  onUpdateProduction,
  factoryProfile,
  onSaveFactoryProfile,
  factoryTheme,
  onChangeFactoryTheme,
  onResetFactoryAccount,
  onDeleteFactoryAccount,
  requests,
  requestFeedError,
  conversations,
  storedMessages,
  messageFeedError,
  onSendMessage,
  pendingChatTarget,
  onClearPendingChatTarget,
  readMessagesMap,
  onMarkConversationRead,
}: {
  page: string;
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  onViewOpportunity: (request: FactoryOpportunity) => void;
  onQuoteOpportunity: (request: FactoryOpportunity) => void;
  onMessagePartner: (target: ChatPartnerTarget) => void;
  quotes: StoredQuote[];
  quoteFeedError: string;
  orders: DashboardOrder[];
  productionOverrides: Record<string, ProductionLineOverride>;
  orderFeedError: string;
  onConfirmOrder: (orderId: string) => Promise<void>;
  onUpdateProduction: (
    orderId: string,
    update: { stage: string; progress: number; note?: string },
  ) => Promise<void>;
  factoryProfile?: FactoryProfileDetails;
  onSaveFactoryProfile?: (profile: FactoryProfileDetails) => Promise<string>;
  factoryTheme?: BuyerTheme;
  onChangeFactoryTheme?: (theme: BuyerTheme) => Promise<void> | void;
  onResetFactoryAccount?: () => Promise<string>;
  onDeleteFactoryAccount?: (password: string) => Promise<void>;
  requests: FactoryOpportunity[];
  requestFeedError: string;
  conversations: ChatConversation[];
  storedMessages: StoredChatMessage[];
  messageFeedError: string;
  onSendMessage: (conversation: ChatConversation, text: string) => Promise<void>;
  pendingChatTarget: ChatPartnerTarget | null;
  onClearPendingChatTarget: () => void;
  readMessagesMap: Record<string, string>;
  onMarkConversationRead: (conversation: ChatConversation) => void;
}) {
  if (page === "Factory Profile") {
    if (!factoryProfile || !onSaveFactoryProfile) {
      return <EmptyState title="Factory profile unavailable" description="Your factory account details could not be loaded." action="Contact support" onAction={() => onContact("Contact support")} />;
    }
    return <FactoryProfile profile={factoryProfile} onSave={onSaveFactoryProfile} />;
  }
  if (page === "Available Capacity") return <CapacityManagement onContact={onContact} onNavigate={onNavigate} factoryProfile={factoryProfile} orders={orders} onSaveFactoryProfile={onSaveFactoryProfile} />;
  if (page === "Buyer Requests") return <FactoryRequests onViewOpportunity={onViewOpportunity} onQuoteOpportunity={onQuoteOpportunity} requests={requests} requestFeedError={requestFeedError} />;
  if (page === "Received Orders") return <OrdersPage factory onContact={onContact} orders={orders} productionOverrides={productionOverrides} onConfirmOrder={onConfirmOrder} onMessagePartner={onMessagePartner} feedError={orderFeedError} />;
  if (page === "My Quotations") return <FactoryQuotations onContact={onContact} quotes={quotes} orders={orders} quoteFeedError={quoteFeedError} />;
  if (page === "Capabilities") {
    if (!factoryProfile || !onSaveFactoryProfile) {
      return <EmptyState title="Factory profile unavailable" description="Your factory capabilities could not be loaded." action="Contact support" onAction={() => onContact("Contact support")} />;
    }
    return <CapabilitiesPage profile={factoryProfile} onSave={onSaveFactoryProfile} />;
  }
  if (page === "Production") {
    return (
      <ProductionManagement
        orders={orders}
        productionOverrides={productionOverrides}
        onUpdateProduction={onUpdateProduction}
        factoryProfile={factoryProfile}
        onMessagePartner={onMessagePartner}
      />
    );
  }
  if (page === "Settings" && factoryProfile && onSaveFactoryProfile && onChangeFactoryTheme && onResetFactoryAccount && onDeleteFactoryAccount) {
    return (
      <FactorySettingsPage
        profile={factoryProfile}
        theme={factoryTheme ?? "default"}
        onSaveProfile={onSaveFactoryProfile}
        onChangeTheme={onChangeFactoryTheme}
        onResetAccount={onResetFactoryAccount}
        onDeleteAccount={onDeleteFactoryAccount}
      />
    );
  }
  return (
    <UtilityPage
      page={page}
      role="factory"
      onContact={onContact}
      onNavigate={onNavigate}
      factoryProfile={factoryProfile}
      conversations={conversations}
      storedMessages={storedMessages}
      messageFeedError={messageFeedError}
      onSendMessage={onSendMessage}
      pendingChatTarget={pendingChatTarget}
      onClearPendingChatTarget={onClearPendingChatTarget}
      readMessagesMap={readMessagesMap}
      onMarkConversationRead={onMarkConversationRead}
    />
  );
}

function CapabilitiesPage({
  profile,
  onSave,
}: {
  profile: FactoryProfileDetails;
  onSave: (profile: FactoryProfileDetails) => Promise<string>;
}) {
  const [processes, setProcesses] = useState(profile.processes);
  const [products, setProducts] = useState(profile.products);
  const [workerCount, setWorkerCount] = useState(profile.workerCount?.toString() ?? "");
  const [productionLines, setProductionLines] = useState(profile.productionLines?.toString() ?? "");
  const [machineInformation, setMachineInformation] = useState(profile.machineInformation ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");

  function toggle(value: string, values: string[], update: (next: string[]) => void) {
    update(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  async function submitCapabilities(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setSaving(true);
    setSaveError("");
    setSaveMessage("");
    try {
      const message = await onSave({
        ...profile,
        processes,
        products,
        workerCount: workerCount.trim() ? Number(workerCount) : undefined,
        productionLines: productionLines.trim() ? Number(productionLines) : undefined,
        machineInformation: machineInformation.trim() || undefined,
      });
      setSaveMessage(message);
    } catch (error) {
      console.error("[Factory capabilities] Failed to save capabilities:", error);
      setSaveError(error instanceof Error ? error.message : "The manufacturing capabilities could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <SectionHeading eyebrow="SHOW WHAT YOU DO BEST" title="Manufacturing capabilities" description="Accurate capability details improve your AI matches and help buyers find the right partner." />
      {saveMessage && <div className="profile-save-message" role="status"><CheckCircle2 size={16} />{saveMessage}</div>}
      <form className="workspace-panel capability-editor" onSubmit={submitCapabilities}>
        <div className="request-form-section"><span className="form-step-number">01</span><div><h3>Processes &amp; expertise</h3><p>Select all processes available at your facility.</p></div></div>
        <h4 className="profile-subhead">Manufacturing processes</h4>
        <div className="selectable-chips">{processOptions.map((option) => <button type="button" className={processes.includes(option) ? "chip-selected" : ""} key={option} onClick={() => toggle(option, processes, setProcesses)}>{processes.includes(option) && <Check size={13} />}{option}</button>)}</div>
        <h4 className="profile-subhead">Product categories</h4>
        <div className="selectable-chips">{productOptions.map((option) => <button type="button" className={products.includes(option) ? "chip-selected" : ""} key={option} onClick={() => toggle(option, products, setProducts)}>{products.includes(option) && <Check size={13} />}{option}</button>)}</div>
        <div className="request-form-grid capabilities-details">
          <label className="workspace-field"><span>Number of workers</span><input type="number" min="0" step="1" value={workerCount} onChange={(event) => setWorkerCount(event.target.value)} placeholder="Not provided" /></label>
          <label className="workspace-field"><span>Production lines</span><input type="number" min="0" step="1" value={productionLines} onChange={(event) => setProductionLines(event.target.value)} placeholder="Not provided" /></label>
          <label className="workspace-field field-full"><span>Machine information</span><textarea rows={3} value={machineInformation} onChange={(event) => setMachineInformation(event.target.value)} placeholder="Describe the machinery available at your facility." /></label>
        </div>
        {saveError && <div className="profile-edit-error" role="alert">{saveError}</div>}
        <div className="request-form-footer">
          <span><ShieldCheck size={15} /> Your capabilities are shared on your public factory profile.</span>
          <button type="submit" className="workspace-primary-button" disabled={saving}>{saving ? "Saving capabilities..." : <>Save capabilities <Check size={15} /></>}</button>
        </div>
      </form>
    </>
  );
}

type ProductionLineReportRow = {
  id: string;
  buyer: string;
  buyerId?: string;
  buyerEmail?: string;
  product: string;
  quantity: string;
  stage: string;
  progress: number;
  status: string;
  date: string;
  note?: string;
};

function ProductionManagement({
  orders = [],
  productionOverrides = {},
  onUpdateProduction,
  factoryProfile,
  onMessagePartner,
}: {
  orders?: DashboardOrder[];
  productionOverrides?: Record<string, ProductionLineOverride>;
  onUpdateProduction?: (
    orderId: string,
    update: { stage: string; progress: number; note?: string },
  ) => Promise<void>;
  factoryProfile?: FactoryProfileDetails;
  onMessagePartner?: (target: ChatPartnerTarget) => void;
}) {
  const [exportMessage, setExportMessage] = useState("");
  const [editingLine, setEditingLine] = useState<ProductionLineReportRow | null>(null);
  const [draftStage, setDraftStage] = useState<string>("Cutting & preparation");
  const [draftProgress, setDraftProgress] = useState<number>(35);
  const [draftNote, setDraftNote] = useState<string>("");
  const [savingUpdate, setSavingUpdate] = useState(false);

  const liveProductionRows: ProductionLineReportRow[] = orders
    .filter((o) => o.status !== "CANCELLED")
    .map((order, idx) => {
      const snap = getOrderProductionSnapshot(order, productionOverrides, idx);
      return {
        id: order.id,
        buyer: order.buyerName || "Brand Buyer",
        buyerId: order.buyerId,
        buyerEmail: order.buyerEmail,
        product: order.product,
        quantity: order.quantity,
        stage: snap.stage,
        progress: snap.progress,
        status: snap.statusLabel,
        date: formatGarmentDate(order.targetDeliveryDate, "Not specified"),
        note: snap.note,
      };
    });

  const demoProductionRows: ProductionLineReportRow[] = orderRows.map((row, index) => {
    const defaultStage = DEFAULT_FLOOR_STAGES[index % DEFAULT_FLOOR_STAGES.length];
    const override = productionOverrides[row.id];
    const stage = override?.stage ?? defaultStage;
    const progress = override ? override.progress : row.progress;

    return {
      id: row.id,
      buyer: row.buyer,
      product: row.product,
      quantity: row.quantity,
      stage,
      progress,
      status: deriveProductionStatus(stage, progress, row.status),
      date: row.date,
      note: override?.note,
    };
  });

  const productionLines = [...liveProductionRows, ...demoProductionRows];
  const inProductionCount = productionLines.filter((item) => item.progress < 100).length;
  const factoryTitle = factoryProfile?.companyName?.trim() || "TechGarments Factory";

  function openLineEditor(line: ProductionLineReportRow) {
    setEditingLine(line);
    setDraftStage(line.stage);
    setDraftProgress(line.progress);
    setDraftNote(line.note ?? "");
  }

  async function handleSaveLineUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingLine || savingUpdate) return;
    setSavingUpdate(true);
    try {
      const clampedProgress = Math.max(0, Math.min(100, Math.round(draftProgress)));
      if (onUpdateProduction) {
        await onUpdateProduction(editingLine.id, {
          stage: draftStage,
          progress: clampedProgress,
          note: draftNote,
        });
      }
      setExportMessage(
        `Updated ${editingLine.id} (${editingLine.product}) to ${draftStage} (${clampedProgress}%) — synced with buyer dashboard.`,
      );
      setEditingLine(null);
    } finally {
      setSavingUpdate(false);
    }
  }

  useEffect(() => {
    if (!editingLine) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setEditingLine(null);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingLine]);

  function downloadCsvLines(lines: ProductionLineReportRow[], filename: string) {
    if (typeof window === "undefined") return;
    const headers = [
      "Order ID",
      "Factory",
      "Buyer",
      "Product",
      "Quantity",
      "Production Stage",
      "Progress (%)",
      "Status",
      "Target Delivery",
      "Floor Notes",
    ];
    const rows = lines.map((line) =>
      [
        line.id,
        factoryTitle,
        line.buyer,
        line.product,
        line.quantity,
        line.stage,
        line.progress,
        line.status,
        line.date,
        line.note || "",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
    const csvContent = "\uFEFF" + [headers.map(escapeCsvCell).join(","), ...rows].join("\n");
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

  function handleExportReport() {
    const todayIso = new Date().toISOString().slice(0, 10);
    const safeSlug = factoryTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "factory";
    const filename = `${safeSlug}-production-report-${todayIso}.csv`;
    downloadCsvLines(productionLines, filename);
    setExportMessage(`Exported ${productionLines.length} production lines to ${filename}.`);
  }

  return (
    <>
      <SectionHeading eyebrow="ON THE FLOOR" title="Production management" description="Monitor progress across your active production lines." />
      {exportMessage && (
        <div className="profile-save-message" role="status">
          <CheckCircle2 size={16} />
          <span>{exportMessage}</span>
        </div>
      )}
      <div className="workspace-stats compact-stats">
        <article className="workspace-stat-card"><span className="stat-label">In production</span><div className="stat-value-line"><strong>{inProductionCount}</strong></div><span className="stat-card-note">Active order lines</span></article>
        <article className="workspace-stat-card"><span className="stat-label">On schedule</span><div className="stat-value-line"><strong>86%</strong></div><span className="stat-card-note">Across active orders</span></article>
        <article className="workspace-stat-card"><span className="stat-label">Due this month</span><div className="stat-value-line"><strong>{Math.min(2, productionLines.length)}</strong></div><span className="stat-card-note">Next: {productionLines[0]?.date || "Nov 20"}</span></article>
        <article className="workspace-stat-card"><span className="stat-label">Tracked lines</span><div className="stat-value-line"><strong>{productionLines.length}</strong></div><span className="stat-card-note">Ready for CSV export</span></article>
      </div>
      <section className="workspace-panel">
        <SectionHeading title="Active production lines" action="Export report" onAction={handleExportReport} />
        <div className="production-lines">
          {productionLines.map((order, index) => (
            <article className="production-line" key={`${order.id}-${index}`}>
              <span className={`line-icon line-${(index % 3) + 1}`}><Shirt size={17} /></span>
              <div className="production-line-info">
                <div><strong>{order.product}</strong><span>{order.id} <i>·</i> {order.buyer} <i>·</i> {order.quantity}</span></div>
                <ProgressBar value={order.progress} label={order.stage} />
              </div>
              <div className="production-line-date"><small>Delivery</small><b>{order.date}</b></div>
              <button
                type="button"
                className="icon-quiet"
                onClick={() => openLineEditor(order)}
                aria-label={`Manage ${order.id}`}
                title="Update floor stage & view details"
              >
                <MoreHorizontal size={19} />
              </button>
            </article>
          ))}
        </div>
      </section>

      {editingLine && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingLine(null);
          }}
        >
          <section
            className="workspace-modal factory-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="production-line-modal-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close production line modal"
              onClick={() => setEditingLine(null)}
            >
              <X size={16} />
            </button>

            <div className="factory-edit-modal-header">
              <div className="modal-icon">
                <Activity size={19} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 id="production-line-modal-title">{editingLine.product}</h2>
                  <StatusBadge
                    tone={
                      editingLine.progress >= 100
                        ? "teal"
                        : editingLine.status === "Awaiting confirmation"
                          ? "amber"
                          : "blue"
                    }
                  >
                    {editingLine.status}
                  </StatusBadge>
                </div>
                <p>
                  {editingLine.id} · Buyer: {editingLine.buyer} · {editingLine.quantity} · Delivery:{" "}
                  {editingLine.date}
                </p>
              </div>
            </div>

            <form className="factory-profile-editor factory-edit-modal-form" onSubmit={handleSaveLineUpdate}>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Current Production Stage</span>
                  <select
                    value={draftStage}
                    onChange={(event) => {
                      const nextStage = event.target.value;
                      setDraftStage(nextStage);
                      if (nextStage === "Completed" || nextStage === "Ready to ship") {
                        setDraftProgress(100);
                      }
                    }}
                  >
                    {PRODUCTION_STAGES.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="workspace-field">
                  <span>Completion Progress ({draftProgress}%)</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={draftProgress}
                    onChange={(event) => setDraftProgress(Number(event.target.value))}
                  />
                </label>

                <label className="workspace-field field-full">
                  <span>Floor / Quality Control Notes</span>
                  <textarea
                    rows={2}
                    value={draftNote}
                    onChange={(event) => setDraftNote(event.target.value)}
                    placeholder="Add line output, inline QC observations, or packing status..."
                  />
                </label>
              </div>

              <div className="request-form-footer" style={{ flexWrap: "wrap", gap: 10 }}>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    className="cancel-button"
                    onClick={() =>
                      downloadCsvLines(
                        [editingLine],
                        `${editingLine.id.toLowerCase()}-production-line.csv`,
                      )
                    }
                  >
                    <Download size={14} /> Export line CSV
                  </button>
                  {onMessagePartner && (editingLine.buyerEmail || editingLine.buyerId) && (
                    <button
                      type="button"
                      className="cancel-button"
                      onClick={() => {
                        const targetLine = editingLine;
                        setEditingLine(null);
                        onMessagePartner({
                          name: targetLine.buyer,
                          partnerId: targetLine.buyerId,
                          partnerEmail: targetLine.buyerEmail,
                          subject: `Production update · ${targetLine.id} (${targetLine.product})`,
                        });
                      }}
                    >
                      <MessageSquare size={14} /> Message buyer
                    </button>
                  )}
                </div>

                <div className="factory-profile-form-actions">
                  <button
                    type="button"
                    className="cancel-button"
                    onClick={() => setEditingLine(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="workspace-primary-button" disabled={savingUpdate}>
                    {savingUpdate ? "Saving..." : <>Save progress <Check size={15} /></>}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

function UtilityPage({
  page,
  role,
  onContact,
  onNavigate,
  conversations = [],
  storedMessages = [],
  messageFeedError = "",
  onSendMessage,
  pendingChatTarget = null,
  onClearPendingChatTarget,
  readMessagesMap = {},
  onMarkConversationRead,
  factoryProfile,
}: {
  page: string;
  role: DashboardRole;
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  conversations?: ChatConversation[];
  storedMessages?: StoredChatMessage[];
  messageFeedError?: string;
  onSendMessage?: (conversation: ChatConversation, text: string) => Promise<void>;
  pendingChatTarget?: ChatPartnerTarget | null;
  onClearPendingChatTarget?: () => void;
  readMessagesMap?: Record<string, string>;
  onMarkConversationRead?: (conversation: ChatConversation) => void;
  factoryProfile?: FactoryProfileDetails;
}) {
  if (page === "Messages" && onSendMessage) {
    return (
      <MessagesPage
        role={role}
        onContact={onContact}
        onNavigate={onNavigate}
        conversations={conversations}
        storedMessages={storedMessages}
        messageFeedError={messageFeedError}
        onSendMessage={onSendMessage}
        pendingTarget={pendingChatTarget}
        onClearPendingTarget={onClearPendingChatTarget}
        readMessagesMap={readMessagesMap}
        onMarkRead={onMarkConversationRead}
      />
    );
  }
  if (page === "Company Profile") return <CompanyProfile onContact={onContact} />;
  if (page === "Verification Documents") return <DocumentsPage factoryProfile={factoryProfile} />;
  if (page === "Settings") return <SettingsPage onContact={onContact} />;
  return <EmptyState title={page} description="This workspace is ready for your next step. Add details or explore the other dashboard tools." action="Back to overview" onAction={() => onNavigate("Overview")} />;
}

function CompanyProfile({ onContact }: { onContact: (title: string) => void }) {
  return (
    <>
      <SectionHeading eyebrow="YOUR BRAND IDENTITY" title="Company profile" description="Keep your company information up to date for factory partners." action="Edit profile" onAction={() => onContact("Edit company profile")} />
      <div className="workspace-two-col"><section className="workspace-panel profile-banner"><div className="factory-logo buyer-logo">N<span>✦</span></div><h2 className="company-profile-name">Northstar Studio</h2><p className="profile-description">Thoughtful essentials for everyday life. We make considered, quality apparel with a focus on responsible materials and timeless design.</p><div className="profile-detail-list"><span>Company type</span><b>Independent clothing brand</b><span>Country</span><b>Copenhagen, Denmark</b><span>Website</span><b>northstarstudio.example</b></div></section><section className="workspace-panel"><SectionHeading title="Account contact" /><div className="contact-detail"><Users size={16} /><span><b>Alex Morgan</b><small>Founder &amp; production lead</small></span></div><div className="contact-detail"><Mail size={16} /><span><b>Email address</b><small>alex@northstarstudio.example</small></span></div><button className="outline-wide-button" onClick={() => onContact("Edit company profile")}>Edit company details <ArrowRight size={14} /></button></section></div>
    </>
  );
}

type ChatMessage = {
  id: string;
  sender: "me" | "them";
  text: string;
  time: string;
  createdAt?: string;
};

type ChatConversation = {
  id: string;
  name: string;
  partnerId?: string;
  partnerEmail?: string;
  partnerLocation?: string;
  partnerRoleLabel: string;
  subject: string;
  time: string;
  latestAt: string;
  unread: boolean;
  color: string;
  isDemo?: boolean;
  messages: ChatMessage[];
};

function buildRoleConversations(
  role: DashboardRole,
  requests: FactoryOpportunity[],
  quotes: StoredQuote[],
  orders: DashboardOrder[],
  factories: FactoryCard[] = [],
  buyers: BuyerPartner[] = [],
  storedMessages: StoredChatMessage[] = [],
  readMessagesMap: Record<string, string> = {},
): ChatConversation[] {
  const colors = ["mint", "blue", "amber"];
  const conversations: ChatConversation[] = [];

  const findExistingConversation = (
    email?: string,
    id?: string,
    name?: string,
    conversationKey?: string,
  ): ChatConversation | undefined => {
    const cleanEmail = email?.trim().toLowerCase() || "";
    const cleanId = id?.trim() || "";
    const cleanName = name?.trim().toLowerCase() || "";
    return conversations.find((conv) => {
      if (conversationKey && conv.id === conversationKey) return true;
      if (cleanEmail && conv.partnerEmail && conv.partnerEmail.toLowerCase() === cleanEmail) return true;
      if (cleanId && conv.partnerId && conv.partnerId === cleanId) return true;
      if (!cleanEmail && !cleanId && cleanName && conv.name.toLowerCase() === cleanName) return true;
      if (conv.isDemo && cleanName && conv.name.toLowerCase() === cleanName) return true;
      return false;
    });
  };

  const upsertPartner = (partner: {
    id?: string;
    name: string;
    partnerId?: string;
    partnerEmail?: string;
    partnerLocation?: string;
    partnerRoleLabel: string;
    subject: string;
    time: string;
    latestAt?: string;
    unread?: boolean;
    isDemo?: boolean;
    messages?: ChatMessage[];
  }): ChatConversation => {
    const cleanName = partner.name.trim() || "Partner";
    const cleanEmail = partner.partnerEmail?.trim().toLowerCase() || "";
    const cleanId = partner.partnerId?.trim() || "";
    const existing = findExistingConversation(cleanEmail, cleanId, cleanName, partner.id);
    if (existing) {
      if (!existing.partnerId && cleanId) existing.partnerId = cleanId;
      if (!existing.partnerEmail && cleanEmail) existing.partnerEmail = cleanEmail;
      if (!existing.partnerLocation && partner.partnerLocation) existing.partnerLocation = partner.partnerLocation;
      if (existing.name === existing.partnerEmail && cleanName !== cleanEmail) existing.name = cleanName;
      return existing;
    }

    const convId =
      partner.id ||
      (cleanEmail
        ? `email:${cleanEmail}`
        : cleanId
          ? `id:${cleanId}`
          : `name:${cleanName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-")}`);

    const created: ChatConversation = {
      id: convId,
      name: cleanName,
      partnerId: cleanId || undefined,
      partnerEmail: cleanEmail || undefined,
      partnerLocation: partner.partnerLocation || undefined,
      partnerRoleLabel: partner.partnerRoleLabel,
      subject: partner.subject,
      time: partner.time,
      latestAt: partner.latestAt || "",
      unread: Boolean(partner.unread),
      color: colors[conversations.length % colors.length],
      isDemo: partner.isDemo,
      messages: partner.messages ? [...partner.messages] : [],
    };
    conversations.push(created);
    return created;
  };

  // 1. Seed conversations from any real messages sent or received
  for (const msg of storedMessages) {
    const partnerName = role === "buyer" ? msg.factoryName : msg.buyerName;
    const partnerEmail = role === "buyer" ? msg.factoryEmail : msg.buyerEmail;
    const partnerId = role === "buyer" ? msg.factoryId : msg.buyerId;
    const isDemoMsg = msg.conversationKey.startsWith("demo:") || (!partnerEmail && !partnerId);

    const conv = upsertPartner({
      id: isDemoMsg ? msg.conversationKey : undefined,
      name: partnerName || partnerEmail || (role === "buyer" ? "Factory" : "Buyer"),
      partnerId,
      partnerEmail,
      partnerLocation: role === "buyer" ? msg.factoryLocation : undefined,
      partnerRoleLabel:
        role === "buyer"
          ? `Factory · ${msg.factoryLocation || "Registered Partner"}`
          : "Buyer · Direct Inquiry",
      subject: msg.senderRole === role ? `You: ${msg.text}` : msg.text,
      time: formatChatTimeLabel(msg.createdAt),
      latestAt: msg.createdAt,
      isDemo: isDemoMsg,
    });

    if (!conv.messages.some((item) => item.id === msg.id)) {
      conv.messages.push({
        id: msg.id,
        sender: msg.senderRole === role ? "me" : "them",
        text: msg.text,
        time: formatChatTimeLabel(msg.createdAt),
        createdAt: msg.createdAt,
      });
    }
    if (msg.createdAt >= conv.latestAt) {
      conv.latestAt = msg.createdAt;
      conv.time = formatChatTimeLabel(msg.createdAt);
      conv.subject = msg.senderRole === role ? `You: ${msg.text}` : msg.text;
    }
  }

  // 2. Add partners from orders, quotes, requests, and registered directories
  if (role === "factory") {
    for (const order of orders) {
      const buyerName = order.buyerName?.trim();
      if (!buyerName && !order.buyerEmail && !order.buyerId) continue;
      upsertPartner({
        name: buyerName || order.buyerEmail || "Buyer",
        partnerId: order.buyerId,
        partnerEmail: order.buyerEmail,
        partnerRoleLabel: "Buyer · Active Order",
        subject: `Order ${order.id} · ${order.product}`,
        time: order.createdAt ? formatChatTimeLabel(order.createdAt) : "Order",
      });
    }

    for (const quote of quotes) {
      const buyerName = quote.buyerName?.trim();
      if (!buyerName && !quote.buyerEmail && !quote.buyerId) continue;
      upsertPartner({
        name: buyerName || quote.buyerEmail || "Buyer",
        partnerId: quote.buyerId,
        partnerEmail: quote.buyerEmail,
        partnerRoleLabel: "Buyer · Quotation",
        subject: `Quotation for ${quote.product}`,
        time: quote.createdAt ? formatChatTimeLabel(quote.createdAt) : "Quote",
      });
    }

    for (const req of requests) {
      const buyerName = req.buyer?.trim();
      if (!buyerName && !req.buyerEmail && !req.buyerId) continue;
      upsertPartner({
        name: buyerName || req.buyerEmail || "Garment buyer",
        partnerId: req.buyerId,
        partnerEmail: req.buyerEmail,
        partnerLocation: req.location,
        partnerRoleLabel: `Buyer · ${req.location || "RFQ Inquiry"}`,
        subject: `RFQ · ${req.product}`,
        time: req.createdAt ? formatChatTimeLabel(req.createdAt) : "RFQ",
      });
    }

    for (const buyer of buyers) {
      upsertPartner({
        name: buyer.name,
        partnerId: buyer.uid,
        partnerEmail: buyer.email,
        partnerLocation: buyer.country,
        partnerRoleLabel: `Buyer · ${buyer.buyerType || "Registered Brand"}`,
        subject: "Start a conversation",
        time: "Registered",
      });
    }

    const baseBuyers: ChatConversation[] = [
      {
        id: "demo:my-brand",
        name: "My Brand",
        partnerRoleLabel: "Buyer · Clothing Brand",
        subject: "Re: Crewneck tee production quote",
        time: "10:42 AM",
        latestAt: "",
        unread: true,
        color: "mint",
        isDemo: true,
        messages: [
          {
            id: "mb-1",
            sender: "them",
            text: "Hi team! We reviewed your quotation for Organic Crewneck Tees and want to finalize Pantone colorways and 220 GSM fabric swatches before issuing the PO.",
            time: "10:24 AM",
          },
          {
            id: "mb-2",
            sender: "me",
            text: "Thanks for reaching out! Lab dips for Midnight Navy and Heather Grey are ready — should we courier the swatches this week?",
            time: "10:31 AM",
          },
          {
            id: "mb-3",
            sender: "them",
            text: "Yes please, share the tracking number here once dispatched so our merchandiser can confirm.",
            time: "10:42 AM",
          },
        ],
      },
      {
        id: "demo:zap-shop",
        name: "Zap Shop",
        partnerRoleLabel: "Buyer · Streetwear Retail",
        subject: "Question on MOQ & hoodie delivery lead time",
        time: "Yesterday",
        latestAt: "",
        unread: true,
        color: "blue",
        isDemo: true,
        messages: [
          {
            id: "zs-1",
            sender: "them",
            text: "Hello! Can your sewing lines accommodate 2,500 heavyweight fleece hoodies with puff-print chest branding for our Q1 drop?",
            time: "Yesterday",
          },
          {
            id: "zs-2",
            sender: "me",
            text: "Yes, we have two fleece lines opening up next month and can hit a 35-day production lead time after PP sample approval.",
            time: "Yesterday",
          },
          {
            id: "zs-3",
            sender: "them",
            text: "Great — we'll share our updated tech pack and grading sheet tonight.",
            time: "Yesterday",
          },
        ],
      },
      {
        id: "demo:nexar",
        name: "Nexar",
        partnerRoleLabel: "Buyer · Apparel Importer",
        subject: "PO & 30% escrow deposit confirmation",
        time: "Nov 09",
        latestAt: "",
        unread: false,
        color: "amber",
        isDemo: true,
        messages: [
          {
            id: "nx-1",
            sender: "them",
            text: "Hi, we approved the pre-production fit sample measurements and initiated the 30% escrow deposit via TechGarments.",
            time: "Nov 09",
          },
          {
            id: "nx-2",
            sender: "me",
            text: "Received, thank you! We are locking in fabric knitting and will post inline milestones under Production.",
            time: "Nov 09",
          },
        ],
      },
    ];

    for (const demo of baseBuyers) {
      const existing = findExistingConversation(undefined, undefined, demo.name, demo.id);
      if (existing) {
        existing.messages = [...demo.messages, ...existing.messages];
        existing.isDemo = existing.partnerEmail || existing.partnerId ? existing.isDemo : true;
      } else {
        conversations.push(demo);
      }
    }
  } else {
    for (const order of orders) {
      const factoryName = order.factoryName?.trim();
      if (!factoryName && !order.factoryEmail && !order.factoryId) continue;
      upsertPartner({
        name: factoryName || order.factoryEmail || "Factory",
        partnerId: order.factoryId,
        partnerEmail: order.factoryEmail,
        partnerRoleLabel: "Factory · Active Order",
        subject: `Order ${order.id} · ${order.product}`,
        time: order.createdAt ? formatChatTimeLabel(order.createdAt) : "Order",
      });
    }

    for (const quote of quotes) {
      const factoryName = quote.factoryName?.trim();
      if (!factoryName && !quote.factoryEmail && !quote.factoryId) continue;
      upsertPartner({
        name: factoryName || quote.factoryEmail || "Factory",
        partnerId: quote.factoryId,
        partnerEmail: quote.factoryEmail,
        partnerLocation: quote.factoryLocation,
        partnerRoleLabel: `Factory · ${quote.factoryLocation || "Verified Partner"}`,
        subject: `Quotation for ${quote.product}`,
        time: quote.createdAt ? formatChatTimeLabel(quote.createdAt) : "Quote",
      });
    }

    for (const factory of factories) {
      const location = [factory.city, factory.country].filter(Boolean).join(", ");
      upsertPartner({
        name: factory.name,
        partnerId: factory.uid,
        partnerEmail: factory.email,
        partnerLocation: location,
        partnerRoleLabel: `Factory · ${location || "Registered Partner"}`,
        subject: factory.products.length ? `Capabilities · ${factory.products.slice(0, 2).join(", ")}` : "Start a conversation",
        time: "Registered",
      });
    }

    const baseFactories: ChatConversation[] = [
      {
        id: "demo:evergreen-apparel-ltd.",
        name: "Evergreen Apparel Ltd.",
        partnerRoleLabel: "Factory · Dhaka, Bangladesh",
        subject: "Re: Organic cotton tee production",
        time: "10:42 AM",
        latestAt: "",
        unread: true,
        color: "mint",
        isDemo: true,
        messages: [
          {
            id: "ea-1",
            sender: "them",
            text: "Hi! We reviewed the tech pack and can confirm we can meet the requested delivery date. We'll send the updated sample photos shortly.",
            time: "10:24 AM",
          },
          {
            id: "ea-2",
            sender: "me",
            text: "That sounds great, thank you! Please include a close-up of the fabric texture if possible.",
            time: "10:31 AM",
          },
          {
            id: "ea-3",
            sender: "them",
            text: "Absolutely — we'll share those this afternoon.",
            time: "10:42 AM",
          },
        ],
      },
      {
        id: "demo:meridian-garments",
        name: "Meridian Garments",
        partnerRoleLabel: "Factory · Gazipur, Bangladesh",
        subject: "Updated quotation for your RFQ",
        time: "Yesterday",
        latestAt: "",
        unread: true,
        color: "blue",
        isDemo: true,
        messages: [
          {
            id: "mg-1",
            sender: "them",
            text: "Hello! We revised our quotation for Classic Pique Polos to $5.65/pc for 3,000 units with a 42-day production lead time.",
            time: "Yesterday",
          },
          {
            id: "mg-2",
            sender: "me",
            text: "Thanks! Can you confirm 30% deposit and 70% against B/L escrow terms?",
            time: "Yesterday",
          },
          {
            id: "mg-3",
            sender: "them",
            text: "Yes, confirmed — milestone terms are locked into the updated quote.",
            time: "Yesterday",
          },
        ],
      },
      {
        id: "demo:thread-loom-works",
        name: "Thread & Loom Works",
        partnerRoleLabel: "Factory · Narayanganj, Bangladesh",
        subject: "Sample approval and next steps",
        time: "Nov 09",
        latestAt: "",
        unread: false,
        color: "amber",
        isDemo: true,
        messages: [
          {
            id: "tl-1",
            sender: "them",
            text: "Pre-production sample passed internal fit measurements and shipped via DHL Express.",
            time: "Nov 09",
          },
          {
            id: "tl-2",
            sender: "me",
            text: "Received and approved — please proceed with bulk fabric booking.",
            time: "Nov 09",
          },
        ],
      },
    ];

    for (const demo of baseFactories) {
      const existing = findExistingConversation(undefined, undefined, demo.name, demo.id);
      if (existing) {
        existing.messages = [...demo.messages, ...existing.messages];
        existing.isDemo = existing.partnerEmail || existing.partnerId ? existing.isDemo : true;
      } else {
        conversations.push(demo);
      }
    }
  }

  for (const conv of conversations) {
    const readAt = readMessagesMap[conv.id] || readMessagesMap[conv.name] || "";
    const incomingRealMessages = conv.messages.filter((m) => m.sender === "them" && m.createdAt);
    if (incomingRealMessages.length > 0) {
      const latestIncomingAt = incomingRealMessages[incomingRealMessages.length - 1].createdAt || "";
      conv.unread = !readAt || latestIncomingAt > readAt;
    } else if (readAt) {
      conv.unread = false;
    }
  }

  return conversations.sort((left, right) => {
    if (left.latestAt && right.latestAt) return right.latestAt.localeCompare(left.latestAt);
    if (left.latestAt) return -1;
    if (right.latestAt) return 1;
    if (!left.isDemo && right.isDemo) return -1;
    if (left.isDemo && !right.isDemo) return 1;
    return 0;
  });
}

const GREETING_NAME_PREFIXES = new Set([
  "md", "md.", "mr", "mr.", "mrs", "mrs.", "ms", "ms.", "miss",
  "dr", "dr.", "prof", "prof.", "eng", "engr", "engr.",
]);

function getGreetingDisplayName(rawName: string, fallback: string): string {
  const parts = rawName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length > 1 && GREETING_NAME_PREFIXES.has(parts[0].toLowerCase())) {
    const candidate = parts.find((part, index) => index > 0 && part.replace(/\./g, "").length > 1);
    if (candidate) return candidate;
    return parts.slice(0, 2).join(" ");
  }
  return parts[0];
}

function MessagesPage({
  role,
  onContact,
  onNavigate,
  conversations,
  storedMessages,
  messageFeedError,
  onSendMessage,
  pendingTarget,
  onClearPendingTarget,
  readMessagesMap,
  onMarkRead,
}: {
  role: DashboardRole;
  onContact: (title: string) => void;
  onNavigate: (label: string) => void;
  conversations: ChatConversation[];
  storedMessages: StoredChatMessage[];
  messageFeedError: string;
  onSendMessage: (conversation: ChatConversation, text: string) => Promise<void>;
  pendingTarget?: ChatPartnerTarget | null;
  onClearPendingTarget?: () => void;
  readMessagesMap: Record<string, string>;
  onMarkRead?: (conversation: ChatConversation) => void;
}) {
  const allConversations = useMemo(() => {
    if (!pendingTarget) return conversations;
    const targetEmail = pendingTarget.partnerEmail?.trim().toLowerCase() || "";
    const targetId = pendingTarget.partnerId?.trim() || "";
    const targetName = pendingTarget.name.trim().toLowerCase();
    const exists = conversations.some(
      (conv) =>
        (targetEmail && conv.partnerEmail?.toLowerCase() === targetEmail) ||
        (targetId && conv.partnerId === targetId) ||
        conv.name.toLowerCase() === targetName,
    );
    if (exists) return conversations;

    const syntheticId = targetEmail
      ? `email:${targetEmail}`
      : targetId
        ? `id:${targetId}`
        : `name:${targetName.replace(/[^a-z0-9._-]+/g, "-")}`;
    const synthetic: ChatConversation = {
      id: syntheticId,
      name: pendingTarget.name,
      partnerId: targetId || undefined,
      partnerEmail: targetEmail || undefined,
      partnerLocation: pendingTarget.partnerLocation,
      partnerRoleLabel:
        role === "buyer"
          ? `Factory · ${pendingTarget.partnerLocation || "Registered Partner"}`
          : `Buyer · ${pendingTarget.partnerLocation || "Partner"}`,
      subject: pendingTarget.subject || "Start a conversation",
      time: "Now",
      latestAt: "",
      unread: false,
      color: "mint",
      messages: [],
    };
    return [synthetic, ...conversations];
  }, [conversations, pendingTarget, role]);

  const [selectedId, setSelectedId] = useState<string>(() => allConversations[0]?.id ?? "");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    if (!pendingTarget) return;
    let active = true;
    const targetEmail = pendingTarget.partnerEmail?.trim().toLowerCase() || "";
    const targetId = pendingTarget.partnerId?.trim() || "";
    const targetName = pendingTarget.name.trim().toLowerCase();
    const matched = allConversations.find(
      (conv) =>
        (targetEmail && conv.partnerEmail?.toLowerCase() === targetEmail) ||
        (targetId && conv.partnerId === targetId) ||
        conv.name.toLowerCase() === targetName,
    );
    if (matched) {
      queueMicrotask(() => {
        if (!active) return;
        setSelectedId(matched.id);
        onMarkRead?.(matched);
        onClearPendingTarget?.();
      });
    }
    return () => {
      active = false;
    };
  }, [allConversations, onClearPendingTarget, onMarkRead, pendingTarget]);

  const activeConversation =
    allConversations.find((item) => item.id === selectedId) ?? allConversations[0];

  const activeReplies = activeConversation?.messages ?? [];

  function selectConversation(conversation: ChatConversation) {
    setSelectedId(conversation.id);
    setSendError("");
    onMarkRead?.(conversation);
  }

  async function handleSendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = message.trim();
    if (!trimmed || !activeConversation || sending) return;
    setSending(true);
    setSendError("");
    try {
      await onSendMessage(activeConversation, trimmed);
      setMessage("");
      onMarkRead?.(activeConversation);
    } catch (error) {
      console.error("[Messages] Failed to send message:", error);
      setSendError(error instanceof Error ? error.message : "Could not send message. Please try again.");
    } finally {
      setSending(false);
    }
  }

  if (!activeConversation) {
    return (
      <EmptyState
        title="No messages yet"
        description={
          role === "factory"
            ? "Buyer inquiries and RFQ conversations will appear here."
            : "Factory conversations and quotation updates will appear here."
        }
        action="Back to overview"
        onAction={() => onNavigate("Overview")}
      />
    );
  }

  const activeHasRealPartner = Boolean(activeConversation.partnerEmail || activeConversation.partnerId);

  return (
    <>
      <SectionHeading
        eyebrow="STAY IN THE LOOP"
        title="Messages"
        description={
          role === "factory"
            ? "Keep every buyer inquiry and production thread in one place."
            : "Keep every factory conversation and quotation thread in one place."
        }
      />
      {messageFeedError && <p className="request-storage-notice" role="status">{messageFeedError}</p>}
      <div className="messages-layout workspace-panel">
        <div className="conversation-list">
          {allConversations.map((conversation) => {
            const isSelected = conversation.id === activeConversation.id;
            const readAt = readMessagesMap[conversation.id] || readMessagesMap[conversation.name] || "";
            const isUnread = conversation.unread && !isSelected && (!readAt || Boolean(conversation.latestAt && conversation.latestAt > readAt));
            return (
              <button
                type="button"
                className={`conversation-preview ${isSelected ? "conversation-selected" : ""}`}
                onClick={() => selectConversation(conversation)}
                key={conversation.id}
              >
                <span className={`quote-avatar avatar-${conversation.color}`}>{initials(conversation.name)}</span>
                <span>
                  <b>{conversation.name}</b>
                  <small>{conversation.subject}</small>
                </span>
                <span className="conversation-time">
                  {conversation.time}
                  {isUnread && <i />}
                </span>
              </button>
            );
          })}
        </div>
        <div className="conversation-thread">
          <div className="thread-header">
            <span className={`quote-avatar avatar-${activeConversation.color}`}>
              {initials(activeConversation.name)}
            </span>
            <span>
              <b>{activeConversation.name}</b>
              <small>
                <span className="online-dot" /> {activeHasRealPartner ? "Connected" : "Sample thread"} · {activeConversation.partnerRoleLabel}
              </small>
            </span>
            <button
              type="button"
              className="icon-quiet"
              onClick={() => onContact(`Conversation with ${activeConversation.name}`)}
              aria-label="Conversation options"
            >
              <MoreHorizontal size={19} />
            </button>
          </div>
          <div className="thread-date">
            {`TODAY, ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric" }).toUpperCase()}`}
          </div>
          {activeReplies.length === 0 ? (
            <div className="request-storage-notice" role="status">
              No messages with {activeConversation.name} yet. Send a message below to start the conversation.
            </div>
          ) : (
            activeReplies.map((item) => (
              <div
                key={item.id}
                className={`message-bubble ${item.sender === "me" ? "sent" : "received"}`}
              >
                {item.text}
                <small>
                  {item.time}
                  {item.sender === "me" && (
                    <>
                      {" "}
                      <Check size={11} />
                    </>
                  )}
                </small>
              </div>
            ))
          )}
          {sendError && <p className="field-error" role="alert">{sendError}</p>}
          <form className="message-composer" onSubmit={(event) => void handleSendMessage(event)}>
            <input
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder={`Message ${activeConversation.name}...`}
              disabled={sending}
            />
            <button aria-label="Send message" type="submit" disabled={sending || !message.trim()}>
              <Send size={16} />
            </button>
          </form>
        </div>
      </div>
      {storedMessages.length > 0 && !activeHasRealPartner && (
        <p className="factory-directory-notice" role="status">
          Tip: Select a registered {role === "buyer" ? "factory" : "buyer"} in the list to sync messages directly to their dashboard.
        </p>
      )}
    </>
  );
}

type DisplayCertificateItem = {
  id: string;
  certificateType: CertificateType;
  name: string;
  authority: string;
  expiryDate: string;
  reviewStatus: CertificateReviewStatus;
  reviewNotes?: string;
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  fileDataUrl?: string;
  submittedAt?: string;
  isBaseline?: boolean;
};

const BASELINE_FACTORY_CERTIFICATES: DisplayCertificateItem[] = [
  {
    id: "baseline-gots",
    certificateType: "GOTS",
    name: "GOTS Certificate",
    authority: "Control Union",
    expiryDate: "2027-08-18",
    reviewStatus: "Verified",
    isBaseline: true,
  },
  {
    id: "baseline-oekotex",
    certificateType: "OEKO-TEX",
    name: "OEKO-TEX® Standard 100",
    authority: "Hohenstein",
    expiryDate: "2026-11-30",
    reviewStatus: "Verified",
    isBaseline: true,
  },
  {
    id: "baseline-bsci",
    certificateType: "BSCI",
    name: "BSCI Audit Report",
    authority: "amfori",
    expiryDate: "2027-01-14",
    reviewStatus: "Verified",
    isBaseline: true,
  },
];

function triggerCertificateDownload(doc: DisplayCertificateItem) {
  if (!doc.fileDataUrl || typeof window === "undefined") return false;
  const link = document.createElement("a");
  link.href = doc.fileDataUrl;
  link.download = doc.fileName || `${doc.certificateType.toLowerCase().replace(/\s+/g, "-")}-certificate`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

function DocumentsPage({ factoryProfile }: { factoryProfile?: FactoryProfileDetails }) {
  const [submittedCerts, setSubmittedCerts] = useState<VerificationCertificateRecord[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<DisplayCertificateItem | null>(null);

  const [certificateType, setCertificateType] = useState<CertificateType>("BGMEA");
  const [issuingBody, setIssuingBody] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [statusBanner, setStatusBanner] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const factoryEmail = (factoryProfile?.email || "").trim().toLowerCase();
  const factoryName = (factoryProfile?.companyName || factoryProfile?.fullName || "Registered Factory").trim();
  const factoryOwner = (factoryProfile?.fullName || "Factory Representative").trim();
  const factoryCountry = [factoryProfile?.city, factoryProfile?.country].filter(Boolean).join(", ") || "Not specified";
  const factoryKey = factoryEmail || factoryName.toLowerCase();

  useEffect(() => {
    let active = true;
    const refreshCerts = async () => {
      const all = await loadVerificationCertificates();
      if (!active) return;
      setSubmittedCerts(all);
    };
    void refreshCerts();
    const unsubscribe = subscribeVerificationCertificates(() => {
      void refreshCerts();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!uploadOpen && !previewDoc) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (previewDoc) {
        setPreviewDoc(null);
      } else if (uploadOpen && !submitting) {
        setUploadOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [uploadOpen, previewDoc, submitting]);

  const ownSubmitted = submittedCerts.filter((item) => {
    if (factoryEmail && item.factoryEmail) {
      return item.factoryEmail.toLowerCase() === factoryEmail;
    }
    return item.factoryKey === factoryKey || item.factoryName === factoryName;
  });

  const submittedTypes = new Set(ownSubmitted.map((item) => item.certificateType));
  const docs: DisplayCertificateItem[] = [
    ...ownSubmitted.map((item) => ({
      id: item.id,
      certificateType: item.certificateType,
      name: item.name,
      authority: item.authority,
      expiryDate: item.expiryDate,
      reviewStatus: item.reviewStatus,
      reviewNotes: item.reviewNotes,
      fileName: item.fileName,
      fileType: item.fileType,
      fileSize: item.fileSize,
      fileDataUrl: item.fileDataUrl,
      submittedAt: item.submittedAt,
    })),
    ...BASELINE_FACTORY_CERTIFICATES.filter((base) => !submittedTypes.has(base.certificateType)),
  ];

  function openUploadModal(presetType?: CertificateType) {
    setCertificateType(presetType ?? "BGMEA");
    setIssuingBody("");
    setExpiryDate("");
    setSelectedFile(null);
    setFormError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    setUploadOpen(true);
  }

  async function handleSubmitCertificate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const cleanAuthority = issuingBody.trim();
    if (!cleanAuthority) {
      setFormError("Please enter the Issuing Body for this certificate.");
      return;
    }
    if (!expiryDate) {
      setFormError("Please select the certificate Expiry Date.");
      return;
    }
    if (!selectedFile) {
      setFormError("Please upload a PDF or image copy of the certificate.");
      return;
    }

    setSubmitting(true);
    setFormError("");
    try {
      const fileDataUrl = await readCertificateFileAsDataUrl(selectedFile);
      const displayName = getCertificateDisplayName(certificateType);
      const record: VerificationCertificateRecord = {
        id: `cert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        factoryKey,
        factoryEmail,
        factoryName,
        factoryOwner,
        factoryCountry,
        certificateType,
        name: displayName,
        authority: cleanAuthority,
        expiryDate,
        fileName: selectedFile.name,
        fileType: selectedFile.type || (selectedFile.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg"),
        fileSize: selectedFile.size,
        fileDataUrl,
        reviewStatus: "Pending Review",
        submittedAt: new Date().toISOString(),
      };
      await saveVerificationCertificate(record);
      setUploadOpen(false);
      setSelectedFile(null);
      setStatusBanner(
        `${displayName} submitted as 'Pending Review' and sent to the Admin Verification Center queue.`,
      );
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Could not upload certificate. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemoveSubmitted(id: string) {
    await deleteVerificationCertificate(id);
    if (previewDoc?.id === id) setPreviewDoc(null);
  }

  const selectedTypeMeta =
    CERTIFICATE_TYPE_OPTIONS.find((item) => item.value === certificateType) ??
    CERTIFICATE_TYPE_OPTIONS[0];
  const pendingCount = docs.filter(
    (doc) => evaluateCertificateStatus(doc.expiryDate, doc.reviewStatus).label === "Pending Review",
  ).length;

  return (
    <>
      <SectionHeading
        eyebrow="TRUST & COMPLIANCE"
        title="Verification documents"
        description="Manage the certificates and audits that support your verified profile."
        action="Upload document"
        onAction={() => openUploadModal()}
      />

      {statusBanner && (
        <div className="profile-save-message" role="status">
          <CheckCircle2 size={16} />
          <span>{statusBanner}</span>
        </div>
      )}

      {pendingCount > 0 && (
        <div className="request-storage-notice" role="status" style={{ marginBottom: 14 }}>
          <Clock3 size={15} />
          <span>
            {pendingCount} {pendingCount === 1 ? "certificate is" : "certificates are"} currently{" "}
            <strong>Pending Review</strong> in the Admin Verification Center queue.
          </span>
        </div>
      )}

      <div className="document-list workspace-panel">
        {docs.map((doc) => {
          const displayState = evaluateCertificateStatus(doc.expiryDate, doc.reviewStatus);
          return (
            <article className="document-item" key={doc.id}>
              <span className="document-icon">
                <FileCheck2 size={19} />
              </span>
              <span className="document-name">
                <b>{doc.name}</b>
                <small>
                  {doc.authority} <i>·</i> {displayState.expirySummary}
                  {doc.fileName && (
                    <>
                      {" "}
                      <i>·</i> {doc.fileName}
                    </>
                  )}
                </small>
                {doc.reviewNotes && (
                  <small className="document-note">Admin note: {doc.reviewNotes}</small>
                )}
              </span>
              <StatusBadge tone={displayState.tone}>{displayState.label}</StatusBadge>
              <div className="document-action-group">
                <button
                  type="button"
                  className="icon-quiet"
                  onClick={() => setPreviewDoc(doc)}
                  aria-label={`View ${doc.name}`}
                  title="Preview certificate"
                >
                  <Eye size={16} />
                </button>
                <button
                  type="button"
                  className="icon-quiet"
                  onClick={() => {
                    if (!triggerCertificateDownload(doc)) {
                      setPreviewDoc(doc);
                    }
                  }}
                  aria-label={`Download ${doc.name}`}
                  title="Download certificate"
                >
                  <Download size={16} />
                </button>
                {!doc.isBaseline && (
                  <button
                    type="button"
                    className="icon-quiet document-remove-btn"
                    onClick={() => void handleRemoveSubmitted(doc.id)}
                    aria-label={`Remove ${doc.name}`}
                    title="Remove uploaded certificate"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </article>
          );
        })}

        <button
          type="button"
          className="document-upload"
          onClick={() => openUploadModal()}
        >
          <Plus size={16} /> Add another certificate
        </button>
      </div>

      {/* Upload Verification Certificate Modal */}
      {uploadOpen && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !submitting) setUploadOpen(false);
          }}
        >
          <section
            className="workspace-modal factory-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="upload-certificate-modal-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close certificate upload modal"
              disabled={submitting}
              onClick={() => setUploadOpen(false)}
            >
              <X size={16} />
            </button>

            <div className="factory-edit-modal-header">
              <div className="modal-icon">
                <Upload size={19} />
              </div>
              <div>
                <h2 id="upload-certificate-modal-title">Upload verification certificate</h2>
                <p>
                  Submit your compliance document for admin review. Approved certificates appear on your verified supplier profile.
                </p>
              </div>
            </div>

            <form className="factory-profile-editor factory-edit-modal-form" onSubmit={handleSubmitCertificate}>
              <div className="request-form-grid">
                <label className="workspace-field">
                  <span>Certificate Type *</span>
                  <select
                    required
                    value={certificateType}
                    onChange={(event) => setCertificateType(event.target.value as CertificateType)}
                  >
                    {CERTIFICATE_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label} — {opt.fullName}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="workspace-field">
                  <span>Expiry Date *</span>
                  <input
                    type="date"
                    required
                    value={expiryDate}
                    onChange={(event) => setExpiryDate(event.target.value)}
                  />
                </label>

                <label className="workspace-field field-full">
                  <span>Issuing Body *</span>
                  <input
                    type="text"
                    required
                    value={issuingBody}
                    onChange={(event) => setIssuingBody(event.target.value)}
                    placeholder={selectedTypeMeta.authorityPlaceholder}
                  />
                </label>
              </div>

              <div className="factory-profile-editor-group">
                <span className="profile-subhead" style={{ display: "block", marginBottom: 8 }}>
                  Certificate File (PDF or Image, max 5 MB) *
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf,image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only-file"
                  onChange={(event) => {
                    const nextFile = event.target.files?.[0] ?? null;
                    setSelectedFile(nextFile);
                    setFormError("");
                  }}
                />
                <button
                  type="button"
                  className="document-file-dropzone"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={18} />
                  {selectedFile ? (
                    <span className="document-file-chosen">
                      <b>{selectedFile.name}</b>
                      <small>
                        {formatCertificateFileSize(selectedFile.size)} · Click to choose a different file
                      </small>
                    </span>
                  ) : (
                    <span className="document-file-chosen">
                      <b>Click to select a PDF or image certificate</b>
                      <small>Accepted formats: PDF, PNG, JPG, WebP, GIF</small>
                    </span>
                  )}
                </button>
              </div>

              {formError && (
                <div className="profile-edit-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="request-form-footer">
                <span>
                  <ShieldCheck size={15} /> Sent straight to Admin Verification Center as Pending Review.
                </span>
                <div className="factory-profile-form-actions">
                  <button
                    type="button"
                    className="cancel-button"
                    disabled={submitting}
                    onClick={() => setUploadOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="workspace-primary-button"
                    disabled={submitting}
                  >
                    {submitting ? "Submitting..." : <>Submit certificate <Check size={15} /></>}
                  </button>
                </div>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Certificate Preview Modal */}
      {previewDoc && (
        <div
          className="workspace-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewDoc(null);
          }}
        >
          <section
            className="workspace-modal factory-edit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="preview-certificate-modal-title"
          >
            <button
              type="button"
              className="modal-close"
              aria-label="Close certificate preview"
              onClick={() => setPreviewDoc(null)}
            >
              <X size={16} />
            </button>

            <div className="factory-edit-modal-header">
              <div className="modal-icon">
                <FileCheck2 size={19} />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 id="preview-certificate-modal-title">{previewDoc.name}</h2>
                  {(() => {
                    const st = evaluateCertificateStatus(previewDoc.expiryDate, previewDoc.reviewStatus);
                    return <StatusBadge tone={st.tone}>{st.label}</StatusBadge>;
                  })()}
                </div>
                <p>
                  {previewDoc.certificateType} · Issued by {previewDoc.authority} ·{" "}
                  {evaluateCertificateStatus(previewDoc.expiryDate, previewDoc.reviewStatus).expirySummary}
                </p>
              </div>
            </div>

            <div className="document-cert-viewer">
              {previewDoc.reviewNotes && (
                <div className="request-storage-notice" style={{ marginBottom: 12 }}>
                  <ShieldCheck size={15} />
                  <span>
                    <strong>Admin review note:</strong> {previewDoc.reviewNotes}
                  </span>
                </div>
              )}

              {previewDoc.fileDataUrl ? (
                previewDoc.fileType?.includes("pdf") || previewDoc.fileName?.toLowerCase().endsWith(".pdf") ? (
                  <iframe
                    src={previewDoc.fileDataUrl}
                    title={previewDoc.name}
                    className="document-viewer-frame"
                  />
                ) : (
                  <div className="document-viewer-image-wrap">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewDoc.fileDataUrl}
                      alt={previewDoc.name}
                      className="document-viewer-image"
                    />
                  </div>
                )
              ) : (
                <div className="document-viewer-empty">
                  <FileText size={28} />
                  <b>Baseline Verified Registry Record</b>
                  <p>
                    No scanned copy is attached to this pre-seeded record. Upload a new {previewDoc.certificateType} file anytime to renew or update it.
                  </p>
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="cancel-button"
                onClick={() => setPreviewDoc(null)}
              >
                Close
              </button>
              {previewDoc.fileDataUrl ? (
                <button
                  type="button"
                  className="workspace-primary-button"
                  onClick={() => triggerCertificateDownload(previewDoc)}
                >
                  <Download size={14} /> Download file
                </button>
              ) : (
                <button
                  type="button"
                  className="workspace-primary-button"
                  onClick={() => {
                    const type = previewDoc.certificateType;
                    setPreviewDoc(null);
                    openUploadModal(type);
                  }}
                >
                  <Upload size={14} /> Upload updated copy
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function SettingsPage({ onContact }: { onContact: (title: string) => void }) {
  return <><SectionHeading eyebrow="MAKE IT YOURS" title="Settings" description="Manage your account preferences and how we keep you in the loop." /><div className="workspace-two-col"><section className="workspace-panel"><SectionHeading title="Notifications" description="Choose the updates you would like to receive." />{["New quotation received", "Production updates", "New matching opportunities", "Messages from partners"].map((name, index) => <label className="setting-row" key={name}><span><b>{name}</b><small>{["When a factory responds to your request", "Milestones and order status changes", "Factories matching your requirements", "New messages and replies"][index]}</small></span><input type="checkbox" defaultChecked={index !== 2} /></label>)}</section><section className="workspace-panel"><SectionHeading title="Account security" /><div className="contact-detail"><ShieldCheck size={16} /><span><b>Password</b><small>Last changed 3 months ago</small></span></div><button className="outline-wide-button" onClick={() => onContact("Password updated")}>Change password <ArrowRight size={14} /></button><div className="contact-detail"><Bell size={16} /><span><b>Two-step verification</b><small>Add another layer of account security</small></span></div><button className="outline-wide-button" onClick={() => onContact("Two-step verification setup")}>Set up verification <ArrowRight size={14} /></button></section></div></>;
}

function EmptyState({ title, description, action, onAction }: { title: string; description: string; action: string; onAction: () => void }) {
  return <div className="workspace-empty"><span><CircleHelp size={22} /></span><h2>{title}</h2><p>{description}</p><button className="workspace-primary-button" onClick={onAction}>{action}<ArrowRight size={15} /></button></div>;
}

export function DashboardWorkspace({
  role,
  fullName,
  userId,
  userEmail,
  factoryProfile,
  onSaveFactoryProfile,
  factoryTheme,
  onChangeFactoryTheme,
  onResetFactoryAccount,
  onDeleteFactoryAccount,
  buyerProfile,
  onSaveBuyerProfile,
  buyerTheme,
  onChangeBuyerTheme,
  onResetBuyerAccount,
  onDeleteBuyerAccount,
  onLogout,
}: {
  role: DashboardRole;
  fullName: string;
  userId?: string;
  userEmail?: string;
  factoryProfile?: FactoryProfileDetails;
  onSaveFactoryProfile?: (profile: FactoryProfileDetails) => Promise<string>;
  factoryTheme?: BuyerTheme;
  onChangeFactoryTheme?: (theme: BuyerTheme) => Promise<void> | void;
  onResetFactoryAccount?: () => Promise<string>;
  onDeleteFactoryAccount?: (password: string) => Promise<void>;
  buyerProfile?: BuyerProfileDetails;
  onSaveBuyerProfile?: (profile: BuyerProfileDetails) => Promise<string>;
  buyerTheme?: BuyerTheme;
  onChangeBuyerTheme?: (theme: BuyerTheme) => Promise<void> | void;
  onResetBuyerAccount?: () => Promise<string>;
  onDeleteBuyerAccount?: (password: string) => Promise<void>;
  onLogout: () => void;
}) {
  const nav = role === "buyer" ? buyerNav : factoryNav;
  const [activePage, setActivePage] = useState("Overview");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [saved, setSaved] = useState<string[]>(() => (role === "buyer" ? loadBuyerSavedFactories(userEmail) : []));
  const [factories, setFactories] = useState<FactoryCard[]>(() => role === "buyer" ? getLocalFactoryCards() : []);
  const [factoriesLoading, setFactoriesLoading] = useState(role === "buyer");
  const [factoryDirectoryError, setFactoryDirectoryError] = useState("");
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [remoteNotifications, setRemoteNotifications] = useState<WorkspaceNotification[]>([]);
  const [localNotifications, setLocalNotifications] = useState<WorkspaceNotification[]>([]);
  const [notificationError, setNotificationError] = useState("");
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const notificationButtonRef = useRef<HTMLButtonElement | null>(null);
  const notificationPopoverRef = useRef<HTMLDivElement | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeSearchIndex, setActiveSearchIndex] = useState(0);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [dialog, setDialog] = useState("");
  const [selectedFactory, setSelectedFactory] = useState<FactoryCard | null>(null);
  const [selectedOpportunity, setSelectedOpportunity] = useState<FactoryOpportunity | null>(null);
  const [quotingOpportunity, setQuotingOpportunity] = useState<FactoryOpportunity | null>(null);
  const [quotePrice, setQuotePrice] = useState("");
  const [quoteLeadTime, setQuoteLeadTime] = useState("");
  const [quoteTerms, setQuoteTerms] = useState("");
  const [quoteError, setQuoteError] = useState("");
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quoteSyncMessage, setQuoteSyncMessage] = useState("");
  const [quoteState, setQuoteState] = useState<{ ownerKey: string; quotes: StoredQuote[] }>({ ownerKey: "", quotes: [] });
  const [quoteFeedError, setQuoteFeedError] = useState("");
  const [orderState, setOrderState] = useState<{ ownerKey: string; orders: DashboardOrder[] }>({ ownerKey: "", orders: [] });
  const [productionOverrides, setProductionOverrides] = useState<Record<string, ProductionLineOverride>>(
    () => loadProductionLineOverrides(),
  );
  const [orderFeedError, setOrderFeedError] = useState("");
  const [logoutConfirmed, setLogoutConfirmed] = useState(false);
  const [productionRequests, setProductionRequests] = useState<BuyerRequestRow[]>([]);
  const [requestStorageError, setRequestStorageError] = useState("");
  const [factoryRequests, setFactoryRequests] = useState<FactoryOpportunity[]>([]);
  const [factoryRequestFeedError, setFactoryRequestFeedError] = useState("");
  const [buyerPartners, setBuyerPartners] = useState<BuyerPartner[]>(() => role === "factory" ? getLocalBuyerPartners() : []);
  const [messageState, setMessageState] = useState<{ ownerKey: string; messages: StoredChatMessage[] }>({ ownerKey: "", messages: [] });
  const [messageFeedError, setMessageFeedError] = useState("");
  const [readMessagesMap, setReadMessagesMap] = useState<Record<string, string>>(() => loadMessageReadMap(role, userEmail));
  const [pendingChatTarget, setPendingChatTarget] = useState<ChatPartnerTarget | null>(null);

  const factoryAccount = role === "factory" && userEmail ? findAccount(userEmail) : undefined;
  const displayName = role === "buyer" ? buyerProfile?.fullName || fullName : factoryProfile?.fullName || fullName;
  const buyerCompanyName = role === "buyer" ? buyerProfile?.companyName?.trim() || "Northstar Studio" : "";
  const factoryCompanyName = role === "factory"
    ? factoryProfile?.companyName?.trim() || factoryAccount?.companyName?.trim() || fullName || "My Factory"
    : "";
  const avatarUrl = role === "buyer" ? buyerProfile?.photoURL?.trim() || "" : factoryProfile?.photoURL?.trim() || "";
  const activeTheme = role === "factory" ? factoryTheme ?? "default" : buyerTheme ?? "default";
  const firstName = getGreetingDisplayName(displayName, role === "buyer" ? "Alex" : "Samira");
  const subtitle = role === "buyer" ? "BUYER WORKSPACE" : "FACTORY WORKSPACE";
  const notifications = useMemo(() => {
    const byEvent = new Map<string, WorkspaceNotification>();
    for (const notification of [
      ...(role === "factory" ? localNotifications : []),
      ...remoteNotifications,
    ]) {
      const eventKey = `${notification.type}:${notification.relatedId}`;
      const previous = byEvent.get(eventKey);
      byEvent.set(eventKey, previous
        ? { ...notification, read: previous.read || notification.read }
        : notification);
    }
    return [...byEvent.values()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 25);
  }, [localNotifications, remoteNotifications, role]);
  const unreadNotificationCount = notifications.filter((notification) => !notification.read).length;
  const quoteOwnerKey = `${role}:${userId ?? ""}:${userEmail?.trim().toLowerCase() ?? ""}`;

  useEffect(() => {
    let active = true;
    let stopNotifications = () => { };
    const stopAuth = onAuthStateChanged(auth, (firebaseUser) => {
      stopNotifications();
      stopNotifications = () => { };
      setRemoteNotifications([]);
      setNotificationError("");
      setNotificationsLoading(Boolean(firebaseUser));
      if (!active || !firebaseUser) {
        setNotificationsLoading(false);
        return;
      }
      if (userEmail && firebaseUser.email?.toLowerCase() !== userEmail.trim().toLowerCase()) {
        setNotificationsLoading(false);
        return;
      }

      stopNotifications = subscribeToWorkspaceNotifications(
        firebaseUser.uid,
        (nextNotifications) => {
          if (!active) return;
          setRemoteNotifications(nextNotifications);
          setNotificationError("");
          setNotificationsLoading(false);
        },
        (error) => {
          console.error("[Notifications] Could not load live notifications:", error);
          if (active) {
            setNotificationError("Notifications could not be loaded. Please try again.");
            setNotificationsLoading(false);
          }
        },
      );
    });

    return () => {
      active = false;
      stopAuth();
      stopNotifications();
    };
  }, [role, userEmail]);

  useEffect(() => {
    if (role !== "factory" || !userEmail) return;
    return subscribeToLocalWorkspaceNotifications(userEmail, setLocalNotifications);
  }, [role, userEmail]);

  async function markAllNotificationsRead(): Promise<void> {
    try {
      await markWorkspaceNotificationsRead(notifications);
    } catch (error) {
      console.error("[Notifications] Could not mark notifications as read:", error);
      setNotificationError("Notifications could not be marked as read. Please try again.");
    }
  }

  async function markNotificationRead(notification: WorkspaceNotification): Promise<void> {
    try {
      await markWorkspaceNotificationsRead([notification]);
    } catch (error) {
      console.error("[Notifications] Could not mark notification as read:", error);
      setNotificationError("The notification could not be marked as read. Please try again.");
    }
  }

  async function sendFactoryProductionNotifications(requestId: string): Promise<void> {
    try {
      await notifyFactoriesOfProductionRequest(requestId);
    } catch (error) {
      console.error("[Notifications] Could not notify factories about the production request:", error);
      setNotificationError("The request was shared, but factory notifications could not be sent.");
    }
  }

  useEffect(() => {
    if (!notificationOpen) return;

    function handleOutsideInteraction(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (notificationPopoverRef.current?.contains(target)) return;
      if (notificationButtonRef.current?.contains(target)) return;
      setNotificationOpen(false);
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setNotificationOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideInteraction);
    document.addEventListener("touchstart", handleOutsideInteraction);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideInteraction);
      document.removeEventListener("touchstart", handleOutsideInteraction);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [notificationOpen]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setNotificationOpen(false);
        setSearchOpen(true);
        requestAnimationFrame(() => {
          if (searchInputRef.current && searchInputRef.current.offsetParent !== null) {
            searchInputRef.current.focus();
            searchInputRef.current.select();
          } else {
            mobileSearchInputRef.current?.focus();
            mobileSearchInputRef.current?.select();
          }
        });
      }
    }

    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (!searchOpen) return;

    function handleOutsideSearch(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (searchContainerRef.current?.contains(target)) return;
      setSearchOpen(false);
    }

    function handleSearchEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSearchOpen(false);
        searchInputRef.current?.blur();
        mobileSearchInputRef.current?.blur();
      }
    }

    document.addEventListener("mousedown", handleOutsideSearch);
    document.addEventListener("touchstart", handleOutsideSearch);
    document.addEventListener("keydown", handleSearchEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideSearch);
      document.removeEventListener("touchstart", handleOutsideSearch);
      document.removeEventListener("keydown", handleSearchEscape);
    };
  }, [searchOpen]);

  const storedQuotes = useMemo(
    () => (quoteState.ownerKey === quoteOwnerKey ? quoteState.quotes : []),
    [quoteState, quoteOwnerKey],
  );
  const storedOrders = useMemo(
    () => (orderState.ownerKey === quoteOwnerKey ? orderState.orders : []),
    [orderState, quoteOwnerKey],
  );
  const storedMessages = useMemo(
    () => (messageState.ownerKey === quoteOwnerKey ? messageState.messages : []),
    [messageState, quoteOwnerKey],
  );
  const enrichedRequests = useMemo(
    () => [...productionRequests, ...requestRows].map((row) => enrichBuyerRequestRow(row, storedQuotes, storedOrders)),
    [productionRequests, storedQuotes, storedOrders],
  );
  const conversations = useMemo(
    () => buildRoleConversations(role, factoryRequests, storedQuotes, storedOrders, factories, buyerPartners, storedMessages, readMessagesMap),
    [role, factoryRequests, storedQuotes, storedOrders, factories, buyerPartners, storedMessages, readMessagesMap],
  );
  const unreadMessagesCount = useMemo(
    () => conversations.filter((conv) => conv.unread).length,
    [conversations],
  );

  const searchResults = useMemo<WorkspaceSearchResult[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const results: WorkspaceSearchResult[] = [];

    const openPage = (label: string) => {
      setActivePage(label);
      setMobileOpen(false);
    };

    if (!q) {
      return nav
        .filter((item) => item.label !== activePage)
        .slice(0, 6)
        .map((item) => ({
          id: `quick-${item.label}`,
          title: item.label,
          subtitle: role === "buyer" ? "Buyer workspace section" : "Factory workspace section",
          category: "Page",
          onSelect: () => openPage(item.label),
        }));
    }

    for (const item of nav) {
      const keywords = WORKSPACE_SEARCH_PAGE_KEYWORDS[item.label] || "";
      if (`${item.label} ${keywords}`.toLowerCase().includes(q)) {
        results.push({
          id: `page-${item.label}`,
          title: item.label,
          subtitle: role === "buyer" ? "Go to buyer workspace section" : "Go to factory workspace section",
          category: "Page",
          onSelect: () => openPage(item.label),
        });
      }
    }

    if (role === "buyer") {
      for (const factory of factories) {
        const text = `${factory.name} ${factory.city} ${factory.country} ${factory.email} ${factory.processes.join(" ")} ${factory.products.join(" ")}`.toLowerCase();
        if (text.includes(q)) {
          const location = [factory.city, factory.country].filter(Boolean).join(", ") || "Location not provided";
          const details = factory.products.slice(0, 2).join(", ") || factory.processes.slice(0, 2).join(", ") || "Registered factory";
          results.push({
            id: `fac-${factory.id}`,
            title: factory.name,
            subtitle: `${location} · ${details}`,
            category: saved.includes(factory.id) ? "Saved" : "Factory",
            onSelect: () => {
              setSelectedFactory(factory);
              setDialog("Factory profile");
              setQuotePrice("");
              setQuoteLeadTime("");
              setQuoteTerms("");
              setQuoteError("");
              setLogoutConfirmed(false);
            },
          });
        }
      }

      for (const req of enrichedRequests) {
        const text = `${req.id} ${req.product} ${req.status} ${req.category || ""} ${req.fabric || ""} ${req.quantity}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `breq-${req.id}`,
            title: req.product,
            subtitle: `${req.id} · ${req.quantity} · ${req.status}`,
            category: "Request",
            onSelect: () => openPage("My Requests"),
          });
        }
      }

      const buyerQuotes = [...storedQuotes.map((quote) => toBuyerQuoteView(quote, storedOrders)), ...quotationRows];
      for (const quote of buyerQuotes) {
        const text = `${quote.id} ${quote.factory} ${quote.product} ${quote.location} ${quote.price} ${quote.status}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `bqt-${quote.id}`,
            title: `${quote.product} — ${quote.factory}`,
            subtitle: `${quote.price} · ${quote.delivery} · ${quote.status}`,
            category: "Quotation",
            onSelect: () => openPage("Received Quotations"),
          });
        }
      }

      const buyerOrderRecords = [
        ...storedOrders.map((order) => ({
          id: order.id,
          company: order.factoryName,
          product: order.product,
          quantity: order.quantity,
          status: order.status === "PENDING_FACTORY_CONFIRMATION"
            ? "Awaiting factory confirmation"
            : order.status === "CONFIRMED" ? "Confirmed" : "Cancelled",
          requestId: order.requestId,
        })),
        ...orderRows.map((row) => ({
          id: row.id,
          company: ({
            "ORD-2804": "Evergreen Apparel Ltd.",
            "ORD-2798": "Meridian Garments",
            "ORD-2786": "Thread & Loom Works",
            "ORD-2764": "Evergreen Apparel Ltd.",
          }[row.id] || "Factory"),
          product: row.product,
          quantity: row.quantity,
          status: row.status,
          requestId: "",
        })),
      ];
      for (const order of buyerOrderRecords) {
        const text = `${order.id} ${order.product} ${order.company} ${order.status} ${order.requestId}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `bord-${order.id}`,
            title: `${order.id}: ${order.product}`,
            subtitle: `${order.company} · ${order.quantity} · ${order.status}`,
            category: "Order",
            onSelect: () => openPage("My Orders"),
          });
        }
      }
    } else {
      const seenRequestIds = new Set<string>();
      for (const req of [...factoryRequests, ...buyerRequests]) {
        if (seenRequestIds.has(req.id)) continue;
        seenRequestIds.add(req.id);
        const text = `${req.id} ${req.product} ${req.buyer} ${req.location} ${req.category || ""} ${req.fabric || ""} ${(req.processes || []).join(" ")}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `freq-${req.id}`,
            title: req.product,
            subtitle: `${req.id} · ${req.buyer} · ${req.quantity}`,
            category: "Buyer Request",
            onSelect: () => setSelectedOpportunity(req),
          });
        }
      }

      const factoryQuotes = [
        ...storedQuotes.map((quote) => ({
          id: quote.id,
          buyer: quote.buyerName || quote.buyerEmail || "Buyer",
          product: quote.product,
          price: `${quote.currency} ${quote.pricePerUnit.toFixed(2)} / unit`,
          delivery: quote.leadTime,
          requestId: quote.requestId,
        })),
        ...quotationsFactory.map((quote, index) => ({
          id: `demo-fq-${index}`,
          buyer: quote.buyer,
          product: quote.product,
          price: quote.price,
          delivery: quote.delivery,
          requestId: "",
        })),
      ];
      for (const quote of factoryQuotes) {
        const text = `${quote.id} ${quote.buyer} ${quote.product} ${quote.price} ${quote.requestId}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `fqt-${quote.id}`,
            title: `${quote.product} — ${quote.buyer}`,
            subtitle: `${quote.price} · ${quote.delivery}`,
            category: "Quotation",
            onSelect: () => openPage("My Quotations"),
          });
        }
      }

      const factoryOrderRecords = [
        ...storedOrders.map((order) => ({
          id: order.id,
          buyer: order.buyerName,
          product: order.product,
          quantity: order.quantity,
          status: order.status === "PENDING_FACTORY_CONFIRMATION"
            ? "Awaiting factory confirmation"
            : order.status === "CONFIRMED" ? "Confirmed" : "Cancelled",
          requestId: order.requestId,
        })),
        ...orderRows.map((row) => ({
          id: row.id,
          buyer: row.buyer,
          product: row.product,
          quantity: row.quantity,
          status: row.status,
          requestId: "",
        })),
      ];
      for (const order of factoryOrderRecords) {
        const text = `${order.id} ${order.product} ${order.buyer} ${order.status} ${order.requestId}`.toLowerCase();
        if (text.includes(q)) {
          results.push({
            id: `ford-${order.id}`,
            title: `${order.id}: ${order.product}`,
            subtitle: `${order.buyer} · ${order.quantity} · ${order.status}`,
            category: "Order",
            onSelect: () => openPage("Received Orders"),
          });
        }
      }
    }

    for (const conv of conversations) {
      if (`${conv.name} ${conv.subject} ${conv.partnerRoleLabel}`.toLowerCase().includes(q)) {
        results.push({
          id: `msg-${conv.id}`,
          title: conv.name,
          subtitle: conv.subject,
          category: "Message",
          onSelect: () => {
            setPendingChatTarget({
              id: conv.id,
              name: conv.name,
              partnerId: conv.partnerId,
              partnerEmail: conv.partnerEmail,
              partnerLocation: conv.partnerLocation,
              subject: conv.subject,
            });
            openPage("Messages");
          },
        });
      }
    }

    return results.slice(0, 8);
  }, [activePage, conversations, enrichedRequests, factories, factoryRequests, nav, role, saved, searchQuery, storedOrders, storedQuotes]);

  function selectSearchResult(result: WorkspaceSearchResult) {
    setSearchOpen(false);
    setSearchQuery("");
    setActiveSearchIndex(0);
    result.onSelect();
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!searchOpen) setSearchOpen(true);
      if (searchResults.length > 0) {
        setActiveSearchIndex((current) => (current + 1) % searchResults.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!searchOpen) setSearchOpen(true);
      if (searchResults.length > 0) {
        setActiveSearchIndex((current) => (current - 1 + searchResults.length) % searchResults.length);
      }
      return;
    }
    if (event.key === "Enter" && searchResults.length > 0) {
      event.preventDefault();
      const target = searchResults[Math.min(activeSearchIndex, searchResults.length - 1)];
      if (target) selectSearchResult(target);
    }
  }

  useEffect(() => {
    if (role !== "buyer" || !userId || !userEmail || typeof indexedDB === "undefined") return;

    let active = true;
    const ownerEmail = userEmail.trim().toLowerCase();
    const syncBuyerRequests = async () => {
      try {
        const localRequests = await loadProductionRequests(userId, ownerEmail);
        if (!active) return;
        setProductionRequests(localRequests);
        setRequestStorageError("");

        const firebaseUser = await ensureFirebaseAccountSession(ownerEmail);
        if (!active || !firebaseUser) return;

        const remoteSnapshot = await getDocs(query(
          collection(db, "orders"),
          where("buyerId", "==", firebaseUser.uid),
        ));
        if (!active) return;

        const remoteRequestIds = new Set(
          remoteSnapshot.docs
            .filter((requestDoc) => requestDoc.data().factoryId === null)
            .map((requestDoc) => requestDoc.id),
        );

        let updatedAny = false;
        const nextRequests = await Promise.all(localRequests.map(async (requestRow) => {
          if (requestRow.isOnline && requestRow.ownerId === firebaseUser.uid) {
            return requestRow;
          }
          if (!remoteRequestIds.has(requestRow.id)) {
            try {
              await shareProductionRequest(requestRow, firebaseUser.uid);
            } catch (syncError) {
              console.warn("[Buyer request] Could not sync local request online:", syncError);
              return requestRow;
            }
            if (active) {
              try {
                await notifyFactoriesOfProductionRequest(requestRow.id);
              } catch (error) {
                console.error("[Notifications] Could not notify factories about the production request:", error);
                if (active) setNotificationError("The request was shared, but factory notifications could not be sent.");
              }
            }
          }
          const onlineRow: BuyerRequestRow = {
            ...requestRow,
            ownerId: firebaseUser.uid,
            ownerEmail,
            isOnline: true,
          };
          updatedAny = true;
          await saveProductionRequest(onlineRow);
          return onlineRow;
        }));

        if (active && updatedAny) {
          setProductionRequests(nextRequests);
          notifyProductionRequestCreated();
        }
      } catch (error) {
        console.error("[Buyer request] Failed to load saved production requests:", error);
        if (active) setRequestStorageError("Saved requests could not be loaded from this browser.");
      }
    };

    void syncBuyerRequests();

    return () => {
      active = false;
    };
  }, [role, userId, userEmail]);

  useEffect(() => {
    if (role !== "factory" || typeof indexedDB === "undefined") return;

    let active = true;
    const refreshLocalRequests = async () => {
      try {
        const localRequests = await loadAllProductionRequests();
        if (active) {
          setFactoryRequests((current) =>
            mergeFactoryOpportunities(current, localRequests.map(toFactoryOpportunity)),
          );
        }
      } catch (error) {
        console.error("[Factory requests] Failed to load browser-saved requests:", error);
        if (active) setFactoryRequestFeedError("Requests saved in this browser could not be loaded.");
      }
    };

    void refreshLocalRequests();
    if (userEmail) {
      void ensureFirebaseAccountSession(userEmail);
    }
    const onLocalRequestUpdate = () => void refreshLocalRequests();
    window.addEventListener("garmentconnect:production-requests-updated", onLocalRequestUpdate);
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("garmentconnect-production-requests")
      : null;
    if (channel) channel.onmessage = onLocalRequestUpdate;

    let stopRemoteRequests = () => { };
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      stopRemoteRequests();
      stopRemoteRequests = () => { };
      if (!active) return;
      if (!firebaseUser) {
        setFactoryRequestFeedError("");
        return;
      }
      if (userEmail && firebaseUser.email?.toLowerCase() !== userEmail.trim().toLowerCase()) {
        return;
      }

      stopRemoteRequests = onSnapshot(
        query(collection(db, "orders"), where("factoryId", "==", null)),
        (snapshot) => {
          if (!active) return;
          const remoteRequests = snapshot.docs
            .filter((request) => request.data().status === "PENDING_QUOTE")
            .map((request) => toRemoteFactoryOpportunity(request.data(), request.id))
            .filter((request): request is FactoryOpportunity => request !== null);
          setFactoryRequests((current) => mergeFactoryOpportunities(current, remoteRequests));
          setFactoryRequestFeedError("");
        },
        (error) => {
          console.error("[Factory requests] Failed to load online buyer requests:", error);
          if (active) setFactoryRequestFeedError("Online buyer requests could not be loaded. Showing requests saved in this browser.");
        },
      );
    });

    return () => {
      active = false;
      window.removeEventListener("garmentconnect:production-requests-updated", onLocalRequestUpdate);
      channel?.close();
      unsubscribe();
      stopRemoteRequests();
    };
  }, [role, userEmail]);

  useEffect(() => {
    if (role !== "buyer") return;

    let active = true;
    const localFactories = getLocalFactoryCards();
    getDocs(collection(db, "factories"))
      .then((snapshot) => {
        if (!active) return;
        const remoteFactories = snapshot.docs.map((factoryDocument) =>
          toFactoryCard(factoryDocument.data(), factoryDocument.id),
        );
        setFactories(mergeFactoryCards(remoteFactories, localFactories));
        setFactoryDirectoryError("");
      })
      .catch((error: unknown) => {
        console.error("[Factory directory] Failed to load Firestore profiles:", error);
        if (!active) return;
        setFactories(localFactories);
        setFactoryDirectoryError(localFactories.length
          ? "The online directory is unavailable. Showing profiles saved in this browser."
          : "Factory profiles could not be loaded. Please try again later.");
      })
      .finally(() => {
        if (active) setFactoriesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [role]);

  useEffect(() => {
    if (!userId || !userEmail) return;
    let active = true;
    let stopRemoteQuotes = () => { };
    const reloadLocalQuotes = () => {
      if (typeof indexedDB === "undefined") {
        if (active) setQuoteFeedError("This browser does not support local quotation storage.");
        return;
      }
      void loadStoredQuotes(role, userId, userEmail)
        .then((quotes) => {
          if (active) {
            setQuoteState((current) => ({
              ownerKey: quoteOwnerKey,
              quotes: mergeStoredQuotes(current.ownerKey === quoteOwnerKey ? current.quotes : [], quotes),
            }));
            setQuoteFeedError("");
          }
        })
        .catch((error: unknown) => {
          console.error("[Quotations] Failed to load browser-saved quotations:", error);
          if (active) setQuoteFeedError("Saved quotations could not be loaded from this browser.");
        });
    };

    reloadLocalQuotes();
    void ensureFirebaseAccountSession(userEmail);
    const onLocalQuoteUpdate = () => reloadLocalQuotes();
    window.addEventListener("garmentconnect:quotes-updated", onLocalQuoteUpdate);
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("garmentconnect-production-quotes")
      : null;
    if (channel) channel.onmessage = onLocalQuoteUpdate;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      stopRemoteQuotes();
      stopRemoteQuotes = () => { };
      if (!active || !firebaseUser || firebaseUser.email?.toLowerCase() !== userEmail.trim().toLowerCase()) return;

      const ownerField = role === "buyer" ? "buyerId" : "factoryId";
      stopRemoteQuotes = onSnapshot(
        query(collection(db, "quotes"), where(ownerField, "==", firebaseUser.uid)),
        (snapshot) => {
          if (!active) return;
          const remoteQuotes = snapshot.docs
            .map((quoteDocument) => toStoredQuote(quoteDocument.data(), quoteDocument.id))
            .filter((quote): quote is StoredQuote => quote !== null);
          setQuoteState((current) => ({
            ownerKey: quoteOwnerKey,
            quotes: mergeStoredQuotes(current.ownerKey === quoteOwnerKey ? current.quotes : [], remoteQuotes),
          }));
          setQuoteFeedError("");
        },
        (error) => {
          console.error("[Quotations] Failed to load online quotations:", error);
          if (active) setQuoteFeedError("Online quotations could not be loaded. Showing quotations saved in this browser.");
        },
      );
    });

    return () => {
      active = false;
      window.removeEventListener("garmentconnect:quotes-updated", onLocalQuoteUpdate);
      channel?.close();
      unsubscribeAuth();
      stopRemoteQuotes();
    };
  }, [role, userId, userEmail, quoteOwnerKey]);

  useEffect(() => {
    if (!userId || !userEmail) return;
    let active = true;
    let stopRemoteOrders = () => { };
    const reloadLocalOrders = () => {
      if (typeof indexedDB === "undefined") {
        if (active) setOrderFeedError("This browser does not support local order storage.");
        return;
      }
      void loadDashboardOrders(role, userId, userEmail)
        .then((orders) => {
          if (active) {
            setOrderState((current) => ({
              ownerKey: quoteOwnerKey,
              orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], orders),
            }));
            setOrderFeedError("");
          }
        })
        .catch((error: unknown) => {
          console.error("[Orders] Failed to load browser-saved orders:", error);
          if (active) setOrderFeedError("Saved order requests could not be loaded from this browser.");
        });
    };

    reloadLocalOrders();
    void ensureFirebaseAccountSession(userEmail);
    const onLocalOrderUpdate = () => {
      setProductionOverrides(loadProductionLineOverrides());
      reloadLocalOrders();
    };
    const onStorageSync = (event: StorageEvent) => {
      if (
        !event.key ||
        event.key === PRODUCTION_OVERRIDES_STORAGE_KEY ||
        event.key === ORDERS_SYNC_STORAGE_KEY
      ) {
        onLocalOrderUpdate();
      }
    };
    window.addEventListener("garmentconnect:orders-updated", onLocalOrderUpdate);
    window.addEventListener("storage", onStorageSync);
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("garmentconnect-orders")
      : null;
    if (channel) channel.onmessage = onLocalOrderUpdate;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      stopRemoteOrders();
      stopRemoteOrders = () => { };
      if (!active || !firebaseUser || firebaseUser.email?.toLowerCase() !== userEmail.trim().toLowerCase()) return;

      const ownerField = role === "buyer" ? "buyerId" : "factoryId";
      stopRemoteOrders = onSnapshot(
        query(collection(db, "orders"), where(ownerField, "==", firebaseUser.uid)),
        (snapshot) => {
          if (!active) return;
          const remoteOrders = snapshot.docs
            .map((orderDocument) => toDashboardOrder(orderDocument.data(), orderDocument.id))
            .filter((order): order is DashboardOrder => order !== null);
          setOrderState((current) => ({
            ownerKey: quoteOwnerKey,
            orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], remoteOrders),
          }));
          setOrderFeedError("");
        },
        (error) => {
          console.error("[Orders] Failed to load online orders:", error);
          if (active) setOrderFeedError("Online order requests could not be loaded. Showing requests saved in this browser.");
        },
      );
    });

    return () => {
      active = false;
      window.removeEventListener("garmentconnect:orders-updated", onLocalOrderUpdate);
      window.removeEventListener("storage", onStorageSync);
      channel?.close();
      unsubscribeAuth();
      stopRemoteOrders();
    };
  }, [role, userId, userEmail, quoteOwnerKey]);

  useEffect(() => {
    if (role !== "factory") return;
    let active = true;
    const localBuyers = getLocalBuyerPartners();
    queueMicrotask(() => {
      if (active) setBuyerPartners(localBuyers);
    });

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      if (!active || !firebaseUser) return;
      getDocs(collection(db, "buyers"))
        .then((snapshot) => {
          if (!active) return;
          const remoteBuyers = snapshot.docs
            .map((buyerDoc) => toBuyerPartner(buyerDoc.data(), buyerDoc.id))
            .filter((buyer): buyer is BuyerPartner => buyer !== null);
          setBuyerPartners(mergeBuyerPartners(remoteBuyers, localBuyers));
        })
        .catch((error: unknown) => {
          console.warn("[Buyer directory] Could not load Firestore buyers:", error);
        });
    });

    return () => {
      active = false;
      unsubscribeAuth();
    };
  }, [role]);

  useEffect(() => {
    if (!userId && !userEmail) return;
    let active = true;
    let stopRemoteById = () => { };
    const cleanEmail = userEmail?.trim().toLowerCase() || "";

    const reloadLocalMessages = () => {
      if (typeof indexedDB === "undefined") {
        if (active) setMessageFeedError("This browser does not support local message storage.");
        return;
      }
      const candidateIds = [userId || "", auth.currentUser?.uid || ""].filter(Boolean);
      void loadStoredMessages(role, candidateIds, cleanEmail)
        .then((messages) => {
          if (active) {
            setMessageState((current) => ({
              ownerKey: quoteOwnerKey,
              messages: mergeStoredMessages(current.ownerKey === quoteOwnerKey ? current.messages : [], messages),
            }));
            setMessageFeedError("");
          }
        })
        .catch((error: unknown) => {
          console.error("[Messages] Failed to load browser-saved messages:", error);
          if (active) setMessageFeedError("Saved messages could not be loaded from this browser.");
        });
    };

    reloadLocalMessages();
    if (cleanEmail) {
      void ensureFirebaseAccountSession(cleanEmail);
    }
    const onLocalMessageUpdate = () => reloadLocalMessages();
    window.addEventListener("garmentconnect:messages-updated", onLocalMessageUpdate);
    const channel = typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("garmentconnect-messages")
      : null;
    if (channel) channel.onmessage = onLocalMessageUpdate;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      stopRemoteById();
      stopRemoteById = () => { };
      if (!active || !firebaseUser) return;
      if (cleanEmail && firebaseUser.email?.toLowerCase() !== cleanEmail) return;

      const idField = role === "buyer" ? "buyerId" : "factoryId";

      const handleSnapshot = (snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => {
        if (!active) return;
        const remoteMessages = snapshot.docs
          .map((messageDoc) => toStoredChatMessage(messageDoc.data(), messageDoc.id))
          .filter((msg): msg is StoredChatMessage => msg !== null);
        setMessageState((current) => ({
          ownerKey: quoteOwnerKey,
          messages: mergeStoredMessages(current.ownerKey === quoteOwnerKey ? current.messages : [], remoteMessages),
        }));
        setMessageFeedError("");
      };

      stopRemoteById = onSnapshot(
        query(collection(db, "messages"), where(idField, "==", firebaseUser.uid)),
        handleSnapshot,
        (error) => {
          console.error("[Messages] Failed to load online messages by ID:", error);
          if (active) setMessageFeedError("Online messages could not be loaded. Showing messages saved in this browser.");
        },
      );

      // Retry syncing any unsynced local messages sent by this user
      if (typeof indexedDB !== "undefined") {
        void loadStoredMessages(role, [userId || "", firebaseUser.uid].filter(Boolean), cleanEmail)
          .then(async (localMsgs) => {
            const unsynced = localMsgs.filter(
              (msg) =>
                !msg.isOnline &&
                msg.senderRole === role &&
                !msg.conversationKey.startsWith("demo:") &&
                (msg.buyerId || msg.buyerEmail) &&
                (msg.factoryId || msg.factoryEmail),
            );
            for (const msg of unsynced) {
              if (!active) return;
              try {
                const remotePayload = {
                  ...msg,
                  ...(role === "buyer" ? { buyerId: firebaseUser.uid } : { factoryId: firebaseUser.uid }),
                  senderId: firebaseUser.uid,
                };
                delete remotePayload.isOnline;
                await setDoc(doc(db, "messages", msg.id), remotePayload);
                await setDoc(
                  doc(db, "conversations", msg.conversationKey),
                  {
                    id: msg.conversationKey,
                    buyerId: remotePayload.buyerId,
                    buyerEmail: remotePayload.buyerEmail,
                    buyerName: remotePayload.buyerName,
                    factoryId: remotePayload.factoryId,
                    factoryEmail: remotePayload.factoryEmail,
                    factoryName: remotePayload.factoryName,
                    lastMessage: remotePayload.text,
                    updatedAt: remotePayload.createdAt,
                  },
                  { merge: true },
                );
                const syncedMsg: StoredChatMessage = { ...remotePayload, isOnline: true };
                await saveStoredMessage(syncedMsg);
                notifyMessagesUpdated();
                try {
                  await notifyWorkspaceUser(
                    role === "buyer" ? remotePayload.factoryId : remotePayload.buyerId,
                    "MESSAGE",
                    msg.id,
                  );
                } catch (notificationSyncError) {
                  console.error("[Notifications] Could not notify the message recipient:", notificationSyncError);
                  if (active) setNotificationError("A synced message notification could not be delivered.");
                }
              } catch (syncError) {
                console.warn("[Messages] Could not sync pending local message:", syncError);
              }
            }
          })
          .catch((error: unknown) => {
            console.error("[Messages] Could not retry syncing saved messages:", error);
          });
      }
    });

    return () => {
      active = false;
      window.removeEventListener("garmentconnect:messages-updated", onLocalMessageUpdate);
      channel?.close();
      unsubscribeAuth();
      stopRemoteById();
    };
  }, [role, userId, userEmail, quoteOwnerKey]);

  function openDialog(title: string) {
    setSelectedFactory(null);
    if (!title.startsWith("Send quotation for ")) setQuotingOpportunity(null);
    setDialog(title);
    setQuotePrice("");
    setQuoteLeadTime("");
    setQuoteTerms("");
    setQuoteError("");
    setQuoteSyncMessage("");
    setLogoutConfirmed(title === "Log out of your account?");
  }

  function openFactoryProfile(factory: FactoryCard) {
    setSelectedFactory(factory);
    setDialog("Factory profile");
    setQuotePrice("");
    setQuoteLeadTime("");
    setQuoteTerms("");
    setQuoteError("");
    setLogoutConfirmed(false);
  }

  function openOpportunityDetails(request: FactoryOpportunity) {
    setSelectedOpportunity(request);
  }

  function openOpportunityQuote(request: FactoryOpportunity) {
    setSelectedOpportunity(null);
    setQuotingOpportunity(request);
    openDialog(`Send quotation for ${request.id}`);
  }

  function closeDialog() {
    setDialog("");
    setSelectedFactory(null);
    setQuotingOpportunity(null);
  }

  async function handleDialogAction() {
    if (selectedFactory) {
      closeDialog();
      return;
    }
    if (logoutConfirmed) {
      onLogout();
      return;
    }
    if (dialog.startsWith("Send quotation for ")) {
      const pricePerUnit = Number(quotePrice);
      const formattedLeadTime = formatGarmentDate(quoteLeadTime, "");
      if (!Number.isFinite(pricePerUnit) || pricePerUnit <= 0 || !quoteLeadTime.trim() || !formattedLeadTime) {
        setQuoteError("Enter a valid unit price greater than zero and select an estimated lead time date.");
        return;
      }
      if (!quotingOpportunity || (!quotingOpportunity.buyerId && !quotingOpportunity.buyerEmail)) {
        setQuoteError("This demo opportunity is not linked to a registered buyer, so it cannot receive a real quotation.");
        return;
      }

      setQuoteSaving(true);
      setQuoteError("");
      let firebaseUser: Awaited<ReturnType<typeof waitForFirebaseUser>>;
      try {
        firebaseUser = await ensureFirebaseAccountSession(userEmail);
      } catch (error) {
        console.error("[Quotations] Failed to restore Firebase sign-in:", error);
        firebaseUser = null;
      }

      const factoryAccount = userEmail ? findAccount(userEmail) : undefined;
      const firebaseFactory = firebaseUser?.email?.toLowerCase() === userEmail?.trim().toLowerCase()
        ? firebaseUser
        : null;

      let effectiveIsOnline = Boolean(quotingOpportunity.isOnline);
      let effectiveBuyerId = quotingOpportunity.buyerId || "";
      if (firebaseFactory && (!effectiveIsOnline || !effectiveBuyerId || effectiveBuyerId.includes("@"))) {
        try {
          const requestSnap = await getDoc(doc(db, "orders", quotingOpportunity.id));
          const requestData = requestSnap.exists() ? requestSnap.data() : null;
          if (requestData && requestData.factoryId === null && requestData.status === "PENDING_QUOTE") {
            effectiveBuyerId = getText(requestData.buyerId) || effectiveBuyerId;
            effectiveIsOnline = Boolean(effectiveBuyerId && !effectiveBuyerId.includes("@"));
          }
        } catch (error) {
          console.warn("[Quotations] Could not inspect remote RFQ state:", error);
        }
      }

      const quote: StoredQuote = {
        id: `QT-${Date.now()}`,
        requestId: quotingOpportunity.id,
        buyerId: effectiveBuyerId,
        buyerEmail: quotingOpportunity.buyerEmail?.trim().toLowerCase() || "",
        buyerName: quotingOpportunity.buyer,
        factoryId: firebaseFactory?.uid || userId || "",
        factoryEmail: userEmail?.trim().toLowerCase() || "",
        factoryName: factoryProfile?.companyName || factoryAccount?.companyName || fullName,
        factoryLocation: [factoryProfile?.city || factoryAccount?.city, factoryProfile?.country || factoryAccount?.country].filter(Boolean).join(", "),
        product: quotingOpportunity.product,
        quantity: quotingOpportunity.quantity,
        pricePerUnit,
        currency: "USD",
        leadTime: formattedLeadTime,
        terms: quoteTerms.trim(),
        status: "PENDING",
        createdAt: new Date().toISOString(),
        category: quotingOpportunity.category || "Other",
        targetDeliveryDate: quotingOpportunity.deadline,
      };

      const canShareOnline = Boolean(
        firebaseFactory &&
        effectiveIsOnline &&
        quote.buyerId &&
        !quote.buyerId.includes("@"),
      );

      let sharedOnline = false;
      if (canShareOnline) {
        try {
          await setDoc(doc(db, "quotes", quote.id), quote);
          sharedOnline = true;
        } catch (error) {
          console.warn("[Quotations] Could not sync quotation to Firestore, falling back to local workspace storage:", error);
        }
      }
      if (sharedOnline) {
        try {
          await notifyWorkspaceUser(quote.buyerId, "QUOTATION", quote.id);
        } catch (error) {
          console.error("[Notifications] Could not notify the buyer about the quotation:", error);
          setNotificationError("The quotation was sent, but the buyer notification could not be delivered.");
        }
      }

      const savedQuote = { ...quote, isOnline: sharedOnline };
      let locallySaved = false;
      try {
        await saveStoredQuote(savedQuote);
        locallySaved = true;
        notifyQuotesUpdated();
      } catch (error) {
        console.error("[Quotations] Failed to save quotation in this browser:", error);
        if (!sharedOnline) {
          setQuoteError(error instanceof Error
            ? `The quotation could not be saved: ${error.message}`
            : "The quotation could not be saved in this browser.");
          setQuoteSaving(false);
          return;
        }
      }

      setQuoteState((current) => ({
        ownerKey: quoteOwnerKey,
        quotes: mergeStoredQuotes(current.ownerKey === quoteOwnerKey ? current.quotes : [], [savedQuote]),
      }));
      setQuoteSyncMessage(sharedOnline
        ? "Quotation sent to the buyer and synced online. Track responses in My Quotations."
        : locallySaved
          ? "Quotation sent to the buyer. Review and track its status in My Quotations."
          : "Quotation shared online. The buyer can review it in their dashboard.");
      setDialog("Quotation sent");
      setQuoteSaving(false);
      return;
    }
    closeDialog();
  }

  async function placeOrderFromQuote(quote: StoredQuote): Promise<RequestSubmissionResult> {
    if (role !== "buyer" || !userId || !userEmail) {
      throw new Error("Your buyer account could not be identified. Please sign in again.");
    }
    if (storedOrders.some((order) => order.quoteId === quote.id && order.status !== "CANCELLED")) {
      throw new Error("An order request has already been sent for this quotation.");
    }

    const firebaseUser = await ensureFirebaseAccountSession(userEmail);
    const firebaseBuyer = firebaseUser?.email?.toLowerCase() === userEmail.trim().toLowerCase()
      ? firebaseUser
      : null;
    let orderQuote = quote;
    if (firebaseBuyer && !orderQuote.isOnline) {
      try {
        const quoteSnapshot = await getDoc(doc(db, "quotes", quote.id));
        if (quoteSnapshot.exists()) {
          const onlineQuote = toStoredQuote(quoteSnapshot.data(), quoteSnapshot.id);
          if (onlineQuote?.buyerId === firebaseBuyer.uid) orderQuote = onlineQuote;
        }
      } catch (error) {
        console.warn("[Orders] Could not verify remote quotation:", error);
      }
    }

    const now = new Date().toISOString();
    const order: DashboardOrder = {
      id: `ORD-${Date.now()}`,
      quoteId: orderQuote.id,
      requestId: orderQuote.requestId,
      buyerId: firebaseBuyer?.uid || orderQuote.buyerId || userId,
      buyerEmail: userEmail.trim().toLowerCase(),
      buyerName: orderQuote.buyerName || findAccount(userEmail)?.companyName || fullName,
      factoryId: orderQuote.factoryId,
      factoryEmail: orderQuote.factoryEmail,
      factoryName: orderQuote.factoryName,
      product: orderQuote.product,
      productType: orderQuote.category || "Other",
      quantity: orderQuote.quantity,
      targetDeliveryDate: orderQuote.targetDeliveryDate || "",
      pricePerUnit: orderQuote.pricePerUnit,
      currency: orderQuote.currency,
      terms: orderQuote.terms,
      status: "PENDING_FACTORY_CONFIRMATION",
      createdAt: now,
      updatedAt: now,
      isOnline: false,
    };

    const canShareOnline = Boolean(
      orderQuote.isOnline &&
      firebaseBuyer &&
      orderQuote.buyerId === firebaseBuyer.uid &&
      orderQuote.factoryId,
    );

    let syncedOnline = false;
    if (canShareOnline) {
      const remoteOrder = { ...order };
      delete remoteOrder.isOnline;
      try {
        await setDoc(doc(db, "orders", order.id), remoteOrder);
        syncedOnline = true;
      } catch (error) {
        console.warn("[Orders] Could not create Firestore order request, storing in workspace:", error);
      }
    }
    if (syncedOnline) {
      try {
        await notifyWorkspaceUser(order.factoryId, "ORDER_REQUEST", order.id);
      } catch (error) {
        console.error("[Notifications] Could not notify the factory about the order request:", error);
        setNotificationError("The order request was sent, but the factory notification could not be delivered.");
      }
    }

    const savedOrder = { ...order, isOnline: syncedOnline };
    await saveDashboardOrder(savedOrder);
    notifyOrdersUpdated();
    notifyQuotesUpdated();

    setOrderState((current) => ({
      ownerKey: quoteOwnerKey,
      orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], [savedOrder]),
    }));
    return {
      shared: syncedOnline,
      message: "Your order request was sent to the factory and is awaiting confirmation. No payment has been taken.",
    };
  }

  async function retrySendingOrder(orderId: string): Promise<void> {
    if (role !== "buyer" || !userEmail) {
      throw new Error("Sign in to your buyer account before retrying this order.");
    }

    const order = storedOrders.find((item) => item.id === orderId);
    if (!order || order.isOnline || order.status !== "PENDING_FACTORY_CONFIRMATION") {
      throw new Error("This order is not eligible to be sent again.");
    }

    const firebaseUser = await ensureFirebaseAccountSession(userEmail);
    if (!firebaseUser) {
      throw new Error("You are not signed in to Firebase. Sign in to your buyer account and retry.");
    }
    if (firebaseUser.email?.toLowerCase() !== userEmail.trim().toLowerCase()) {
      throw new Error("A different Firebase account is signed in. Switch to your buyer account and retry.");
    }

    let quoteSnapshot;
    try {
      quoteSnapshot = await getDoc(doc(db, "quotes", order.quoteId));
    } catch (error) {
      console.error("[Orders] Failed to verify the quotation before retrying:", error);
      const details = error instanceof Error ? error.message : "The quotation could not be checked.";
      throw new Error(`The order was not synced online. Could not verify its online quotation. ${details}`);
    }

    if (!quoteSnapshot.exists() || quoteSnapshot.data().status !== "PENDING") {
      throw new Error("This order's quotation has not been synced to Firebase yet, so it remains tracked locally.");
    }
    const quote = toStoredQuote(quoteSnapshot.data(), quoteSnapshot.id);
    if (!quote || quote.buyerId !== firebaseUser.uid || quote.requestId !== order.requestId) {
      throw new Error("This order does not match an online quotation for your buyer account.");
    }

    const updatedOrder: DashboardOrder = {
      ...order,
      buyerId: firebaseUser.uid,
      buyerEmail: userEmail.trim().toLowerCase(),
      buyerName: quote.buyerName || order.buyerName,
      factoryId: quote.factoryId,
      factoryEmail: quote.factoryEmail,
      factoryName: quote.factoryName,
      product: quote.product,
      productType: quote.category || order.productType,
      quantity: quote.quantity || order.quantity,
      targetDeliveryDate: quote.targetDeliveryDate || order.targetDeliveryDate,
      pricePerUnit: quote.pricePerUnit,
      currency: quote.currency,
      terms: quote.terms,
      updatedAt: new Date().toISOString(),
      isOnline: true,
    };

    const orderRef = doc(db, "orders", order.id);
    let createdOnline = false;
    try {
      const existingOrderSnapshot = await getDoc(orderRef);
      if (existingOrderSnapshot.exists()) {
        const existingOrder = toDashboardOrder(existingOrderSnapshot.data(), existingOrderSnapshot.id);
        if (
          !existingOrder ||
          existingOrder.buyerId !== firebaseUser.uid ||
          existingOrder.quoteId !== quote.id ||
          existingOrder.factoryId !== quote.factoryId
        ) {
          throw new Error("An order with this ID already exists and does not match this request.");
        }
        Object.assign(updatedOrder, existingOrder);
      } else {
        const remoteOrder = { ...updatedOrder };
        delete remoteOrder.isOnline;
        await setDoc(orderRef, remoteOrder);
        createdOnline = true;
      }
    } catch (error) {
      console.error("[Orders] Failed to resend the saved order request:", error);
      const details = error instanceof Error ? error.message : "Online order storage failed.";
      throw new Error(`The order request could not be sent to the factory. ${details}`);
    }

    if (createdOnline) {
      try {
        await notifyWorkspaceUser(updatedOrder.factoryId, "ORDER_REQUEST", updatedOrder.id);
      } catch (error) {
        console.error("[Notifications] Could not notify the factory about the order request:", error);
        setNotificationError("The order request was sent, but the factory notification could not be delivered.");
      }
    }

    await saveDashboardOrder(updatedOrder);
    notifyOrdersUpdated();
    notifyQuotesUpdated();

    setOrderState((current) => ({
      ownerKey: quoteOwnerKey,
      orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], [updatedOrder]),
    }));
  }

  async function confirmFactoryOrder(orderId: string): Promise<void> {
    if (role !== "factory") throw new Error("Only the factory assigned to an order can confirm it.");
    const order = storedOrders.find((item) => item.id === orderId);
    if (!order || order.status !== "PENDING_FACTORY_CONFIRMATION") {
      throw new Error("This order request is no longer awaiting confirmation.");
    }

    const firebaseUser = await ensureFirebaseAccountSession(userEmail);
    const firebaseFactory = firebaseUser?.email?.toLowerCase() === userEmail?.trim().toLowerCase()
      ? firebaseUser
      : null;
    const updatedOrder: DashboardOrder = {
      ...order,
      status: "CONFIRMED",
      updatedAt: new Date().toISOString(),
    };

    let updatedOnline = false;
    if (order.isOnline && firebaseFactory && firebaseFactory.uid === order.factoryId) {
      try {
        await updateDoc(doc(db, "orders", order.id), {
          status: "CONFIRMED",
          updatedAt: updatedOrder.updatedAt,
        });
        updatedOnline = true;
      } catch (error) {
        console.warn("[Orders] Could not update Firestore order status, persisting locally:", error);
      }
    }
    if (updatedOnline) {
      try {
        await notifyWorkspaceUser(order.buyerId, "ORDER_CONFIRMED", order.id);
      } catch (error) {
        console.error("[Notifications] Could not notify the buyer about the confirmed order:", error);
        setNotificationError("The order was confirmed, but the buyer notification could not be delivered.");
      }
    }

    await saveDashboardOrder(updatedOrder);
    notifyOrdersUpdated();
    notifyQuotesUpdated();

    setOrderState((current) => ({
      ownerKey: quoteOwnerKey,
      orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], [updatedOrder]),
    }));
  }

  async function updateFactoryOrderProduction(
    orderId: string,
    update: { stage: string; progress: number; note?: string },
  ): Promise<void> {
    const clampedProgress = Math.max(0, Math.min(100, Math.round(update.progress)));
    const trimmedNote = update.note?.trim() || undefined;
    const nextOverrides: Record<string, ProductionLineOverride> = {
      ...productionOverrides,
      [orderId]: {
        stage: update.stage,
        progress: clampedProgress,
        note: trimmedNote,
      },
    };
    setProductionOverrides(nextOverrides);
    saveProductionLineOverrides(nextOverrides);

    const existingOrder = storedOrders.find((item) => item.id === orderId);
    if (existingOrder) {
      const updatedOrder: DashboardOrder = {
        ...existingOrder,
        productionStage: update.stage,
        productionProgress: clampedProgress,
        productionNotes: trimmedNote,
        updatedAt: new Date().toISOString(),
      };

      const firebaseUser = await ensureFirebaseAccountSession(userEmail);
      const firebaseFactory = firebaseUser?.email?.toLowerCase() === userEmail?.trim().toLowerCase()
        ? firebaseUser
        : null;

      if (existingOrder.isOnline && firebaseFactory && firebaseFactory.uid === existingOrder.factoryId) {
        try {
          await updateDoc(doc(db, "orders", existingOrder.id), {
            productionStage: updatedOrder.productionStage,
            productionProgress: updatedOrder.productionProgress,
            productionNotes: updatedOrder.productionNotes ?? "",
            updatedAt: updatedOrder.updatedAt,
          });
        } catch (error) {
          console.warn("[Orders] Could not update Firestore production progress, persisting locally:", error);
        }
      }

      if (typeof indexedDB !== "undefined") {
        await saveDashboardOrder(updatedOrder);
      }

      setOrderState((current) => ({
        ownerKey: quoteOwnerKey,
        orders: mergeDashboardOrders(current.ownerKey === quoteOwnerKey ? current.orders : [], [updatedOrder]),
      }));
    }

    notifyOrdersUpdated();
  }

  function navigate(label: string) {
    if (label === "Overview") setActivePage(label);
    else if (nav.some((item) => item.label === label)) setActivePage(label);
    else setDialog(label);
    setMobileOpen(false);
  }

  function toggleSave(name: string) {
    setSaved((current) => {
      const next = current.includes(name) ? current.filter((item) => item !== name) : [...current, name];
      if (role === "buyer") {
        persistBuyerSavedFactories(next, userEmail);
      }
      return next;
    });
  }

  async function handleResetBuyerWorkspace(): Promise<string> {
    if (!onResetBuyerAccount) {
      throw new Error("Account reset is unavailable right now.");
    }
    const message = await onResetBuyerAccount();
    setSaved([]);
    setProductionRequests([]);
    setQuoteState({ ownerKey: quoteOwnerKey, quotes: [] });
    setOrderState({ ownerKey: quoteOwnerKey, orders: [] });
    setMessageState({ ownerKey: quoteOwnerKey, messages: [] });
    return message;
  }

  async function handleResetFactoryWorkspace(): Promise<string> {
    if (!onResetFactoryAccount) {
      throw new Error("Account reset is unavailable right now.");
    }
    const message = await onResetFactoryAccount();
    setQuoteState({ ownerKey: quoteOwnerKey, quotes: [] });
    setOrderState({ ownerKey: quoteOwnerKey, orders: [] });
    setMessageState({ ownerKey: quoteOwnerKey, messages: [] });
    return message;
  }

  function markConversationRead(conversation: ChatConversation) {
    const readTimestamp = conversation.latestAt || new Date().toISOString();
    setReadMessagesMap((current) => {
      const existing = current[conversation.id];
      if (existing && existing >= readTimestamp) return current;
      const next = {
        ...current,
        [conversation.id]: readTimestamp,
        [conversation.name]: readTimestamp,
      };
      persistMessageReadMap(next, role, userEmail);
      return next;
    });
  }

  function openDirectMessage(target: ChatPartnerTarget) {
    setPendingChatTarget(target);
    setSelectedFactory(null);
    setSelectedOpportunity(null);
    setDialog("");
    setActivePage("Messages");
    setMobileOpen(false);
  }

  function openMessageForFactory(factory: FactoryCard) {
    const location = [factory.city, factory.country].filter(Boolean).join(", ");
    openDirectMessage({
      name: factory.name,
      partnerId: factory.uid,
      partnerEmail: factory.email,
      partnerLocation: location,
    });
  }

  async function sendWorkspaceMessage(conversation: ChatConversation, text: string): Promise<void> {
    const cleanText = text.trim();
    if (!cleanText) return;
    const cleanEmail = userEmail?.trim().toLowerCase() || "";
    const myAccount = cleanEmail ? findAccount(cleanEmail) : undefined;
    const now = new Date().toISOString();

    let firebaseUser: Awaited<ReturnType<typeof waitForFirebaseUser>> = null;
    if (cleanEmail) {
      try {
        firebaseUser = await ensureFirebaseAccountSession(cleanEmail);
      } catch (error) {
        console.warn("[Messages] Could not restore Firebase session before sending:", error);
      }
    }
    const matchingFirebaseUser =
      firebaseUser && (!cleanEmail || firebaseUser.email?.toLowerCase() === cleanEmail)
        ? firebaseUser
        : null;
    const myId = matchingFirebaseUser?.uid || userId || cleanEmail;

    let buyerId = "";
    let buyerEmail = "";
    let buyerName = "";
    let factoryId = "";
    let factoryEmail = "";
    let factoryName = "";
    let factoryLocation = "";

    if (role === "buyer") {
      buyerId = myId;
      buyerEmail = cleanEmail;
      buyerName = buyerProfile?.companyName?.trim() || myAccount?.companyName?.trim() || buyerProfile?.fullName || fullName;

      const matchedFactory = factories.find(
        (factory) =>
          (conversation.partnerEmail && factory.email === conversation.partnerEmail.toLowerCase()) ||
          (conversation.partnerId && factory.uid === conversation.partnerId) ||
          factory.name.toLowerCase() === conversation.name.toLowerCase(),
      );
      factoryId = conversation.partnerId || matchedFactory?.uid || "";
      factoryEmail = (conversation.partnerEmail || matchedFactory?.email || "").trim().toLowerCase();
      factoryName = conversation.name || matchedFactory?.name || factoryEmail || "Factory";
      factoryLocation =
        conversation.partnerLocation ||
        [matchedFactory?.city, matchedFactory?.country].filter(Boolean).join(", ");
    } else {
      factoryId = myId;
      factoryEmail = cleanEmail;
      factoryName = factoryProfile?.companyName?.trim() || myAccount?.companyName?.trim() || factoryProfile?.fullName || fullName;
      factoryLocation = [factoryProfile?.city || myAccount?.city, factoryProfile?.country || myAccount?.country]
        .filter(Boolean)
        .join(", ");

      const matchedBuyer = buyerPartners.find(
        (buyer) =>
          (conversation.partnerEmail && buyer.email === conversation.partnerEmail.toLowerCase()) ||
          (conversation.partnerId && buyer.uid === conversation.partnerId) ||
          buyer.name.toLowerCase() === conversation.name.toLowerCase(),
      );
      buyerId = conversation.partnerId || matchedBuyer?.uid || "";
      buyerEmail = (conversation.partnerEmail || matchedBuyer?.email || "").trim().toLowerCase();
      buyerName = conversation.name || matchedBuyer?.name || buyerEmail || "Garment buyer";
    }

    const isDemoThread = Boolean(conversation.isDemo && !buyerEmail && !factoryEmail) ||
      (role === "buyer" ? !factoryEmail && !factoryId : !buyerEmail && !buyerId);

    const conversationKey = isDemoThread
      ? conversation.id
      : buildConversationKey(buyerEmail, buyerId, factoryEmail, factoryId, conversation.name);

    const chatMessage: StoredChatMessage = {
      id: `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      conversationKey,
      buyerId,
      buyerEmail,
      buyerName,
      factoryId,
      factoryEmail,
      factoryName,
      factoryLocation,
      senderRole: role,
      senderId: myId,
      senderEmail: cleanEmail,
      senderName: role === "buyer" ? buyerName : factoryName,
      text: cleanText,
      createdAt: now,
      isOnline: false,
    };

    await saveStoredMessage(chatMessage);
    setMessageState((current) => ({
      ownerKey: quoteOwnerKey,
      messages: mergeStoredMessages(current.ownerKey === quoteOwnerKey ? current.messages : [], [chatMessage]),
    }));
    notifyMessagesUpdated();

    if (!isDemoThread && matchingFirebaseUser) {
      const remoteMessage = { ...chatMessage };
      delete remoteMessage.isOnline;
      try {
        await setDoc(doc(db, "messages", chatMessage.id), remoteMessage);
        await setDoc(
          doc(db, "conversations", conversationKey),
          {
            id: conversationKey,
            buyerId,
            buyerEmail,
            buyerName,
            factoryId,
            factoryEmail,
            factoryName,
            lastMessage: cleanText,
            updatedAt: now,
          },
          { merge: true },
        );
        const onlineMessage: StoredChatMessage = { ...chatMessage, isOnline: true };
        await saveStoredMessage(onlineMessage);
        setMessageState((current) => ({
          ownerKey: quoteOwnerKey,
          messages: mergeStoredMessages(current.ownerKey === quoteOwnerKey ? current.messages : [], [onlineMessage]),
        }));
        notifyMessagesUpdated();
        try {
          await notifyWorkspaceUser(
            role === "buyer" ? factoryId : buyerId,
            "MESSAGE",
            chatMessage.id,
          );
        } catch (error) {
          console.error("[Notifications] Could not notify the message recipient:", error);
          setNotificationError("The message was sent, but its notification could not be delivered.");
        }
      } catch (error) {
        console.warn("[Messages] Could not sync message to Firestore, kept locally:", error);
      }
    }
  }

  async function addProductionRequest(request: BuyerRequestRow): Promise<RequestSubmissionResult> {
    if (!userId) throw new Error("Your account could not be identified. Please sign in again.");
    const buyerAccount = userEmail ? findAccount(userEmail) : undefined;
    const savedRequest: BuyerRequestRow = {
      ...request,
      buyerName: buyerProfile?.companyName || buyerAccount?.companyName || buyerProfile?.fullName || buyerAccount?.fullName || fullName,
      location: buyerProfile?.country || buyerAccount?.country || "",
      ownerId: userId,
      ownerEmail: userEmail?.trim().toLowerCase(),
      isOnline: false,
    };
    await saveProductionRequest(savedRequest);
    setProductionRequests((current) => [savedRequest, ...current.filter((item) => item.id !== savedRequest.id)]);
    setRequestStorageError("");
    notifyProductionRequestCreated();

    const firebaseUser = await ensureFirebaseAccountSession(userEmail);
    if (!firebaseUser || firebaseUser.email?.toLowerCase() !== userEmail?.trim().toLowerCase()) {
      return {
        shared: false,
        message: "Request saved locally and shared with connected browser tabs. Sign in with Firebase to sync across devices.",
      };
    }

    try {
      await shareProductionRequest(savedRequest, firebaseUser.uid);
      await sendFactoryProductionNotifications(savedRequest.id);
      const onlineRequest: BuyerRequestRow = {
        ...savedRequest,
        ownerId: firebaseUser.uid,
        isOnline: true,
      };
      await saveProductionRequest(onlineRequest);
      setProductionRequests((current) => [onlineRequest, ...current.filter((item) => item.id !== onlineRequest.id)]);
      notifyProductionRequestCreated();
      return {
        shared: true,
        message: "Request shared with factories and saved under My Requests.",
      };
    } catch (error) {
      console.error("[Buyer request] Failed to share request with factories:", error);
      return {
        shared: false,
        message: "Request saved locally and shared in this browser; online sync will retry automatically.",
      };
    }
  }

  function pageContent() {
    if (activePage === "Overview") {
      return role === "buyer"
        ? <BuyerOverview onNavigate={navigate} saved={saved} onToggleSave={toggleSave} onViewFactory={openFactoryProfile} onMessageFactory={openMessageForFactory} firstName={firstName} requests={enrichedRequests} quotes={storedQuotes} orders={storedOrders} productionOverrides={productionOverrides} factories={factories} factoriesLoading={factoriesLoading} factoryDirectoryError={factoryDirectoryError} />
        : <FactoryOverview onNavigate={navigate} onViewOpportunity={openOpportunityDetails} onQuoteOpportunity={openOpportunityQuote} onConfirmOrder={confirmFactoryOrder} firstName={firstName} factoryProfile={factoryProfile} requests={factoryRequests} quotes={storedQuotes} orders={storedOrders} requestFeedError={factoryRequestFeedError} />;
    }
    if (role === "buyer") {
      if (activePage === "Find Factories") return <Marketplace factories={factories} factoriesLoading={factoriesLoading} factoryDirectoryError={factoryDirectoryError} saved={saved} onToggleSave={toggleSave} onViewFactory={openFactoryProfile} />;
      if (activePage === "Post Production Request") return <PostRequest onSubmitted={addProductionRequest} />;
      return (
        <BuyerGenericPage
          page={activePage}
          onContact={openDialog}
          onNavigate={navigate}
          saved={saved}
          onToggleSave={toggleSave}
          factories={factories}
          onViewFactory={openFactoryProfile}
          onMessagePartner={openDirectMessage}
          requests={enrichedRequests}
          quotes={storedQuotes}
          quoteFeedError={quoteFeedError}
          orders={storedOrders}
          productionOverrides={productionOverrides}
          orderFeedError={orderFeedError}
          onRequestOrder={placeOrderFromQuote}
          onRetryOrder={retrySendingOrder}
          storageError={typeof indexedDB === "undefined" ? "This browser does not support saving requests locally." : requestStorageError}
          buyerProfile={buyerProfile}
          onSaveBuyerProfile={onSaveBuyerProfile}
          buyerTheme={buyerTheme}
          onChangeBuyerTheme={onChangeBuyerTheme}
          onResetBuyerAccount={handleResetBuyerWorkspace}
          onDeleteBuyerAccount={onDeleteBuyerAccount}
          conversations={conversations}
          storedMessages={storedMessages}
          messageFeedError={messageFeedError}
          onSendMessage={sendWorkspaceMessage}
          pendingChatTarget={pendingChatTarget}
          onClearPendingChatTarget={() => setPendingChatTarget(null)}
          readMessagesMap={readMessagesMap}
          onMarkConversationRead={markConversationRead}
        />
      );
    }
    return (
      <FactoryGenericPage
        page={activePage}
        onContact={openDialog}
        onNavigate={navigate}
        onViewOpportunity={openOpportunityDetails}
        onQuoteOpportunity={openOpportunityQuote}
        onMessagePartner={openDirectMessage}
        quotes={storedQuotes}
        quoteFeedError={quoteFeedError}
        orders={storedOrders}
        productionOverrides={productionOverrides}
        orderFeedError={orderFeedError}
        onConfirmOrder={confirmFactoryOrder}
        onUpdateProduction={updateFactoryOrderProduction}
        factoryProfile={factoryProfile}
        onSaveFactoryProfile={onSaveFactoryProfile}
        factoryTheme={factoryTheme}
        onChangeFactoryTheme={onChangeFactoryTheme}
        onResetFactoryAccount={handleResetFactoryWorkspace}
        onDeleteFactoryAccount={onDeleteFactoryAccount}
        requests={factoryRequests}
        requestFeedError={factoryRequestFeedError}
        conversations={conversations}
        storedMessages={storedMessages}
        messageFeedError={messageFeedError}
        onSendMessage={sendWorkspaceMessage}
        pendingChatTarget={pendingChatTarget}
        onClearPendingChatTarget={() => setPendingChatTarget(null)}
        readMessagesMap={readMessagesMap}
        onMarkConversationRead={markConversationRead}
      />
    );
  }

  return (
    <div className={`dashboard-workspace ${role === "factory" ? "factory-workspace" : "buyer-workspace"} workspace-theme-${activeTheme}`}>
      {mobileOpen && <button className="sidebar-backdrop" aria-label="Close menu" onClick={() => setMobileOpen(false)} />}
      <aside className={`workspace-sidebar flex flex-col h-screen h-dvh overflow-hidden ${mobileOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-brand-wrap shrink-0"><DashboardBrand role={role} /><button className="sidebar-close" aria-label="Close menu" onClick={() => setMobileOpen(false)}><X size={18} /></button></div>
        <div className="workspace-switch shrink-0"><span className={`workspace-switch-icon ${role}`}><BriefcaseBusiness size={16} /></span><span><b>{role === "buyer" ? buyerCompanyName : factoryCompanyName}</b><small>{subtitle}</small></span><ChevronDown size={15} /></div>
        <span className="sidebar-label shrink-0">WORKSPACE</span>
        <nav className="sidebar-nav flex-1 min-h-0 overflow-y-auto" aria-label="Dashboard navigation">
          {nav.map(({ label, icon: Icon }) => (
            <button key={label} title={label} aria-label={label} className={`sidebar-link ${activePage === label ? "sidebar-link-active" : ""}`} onClick={() => navigate(label)}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
              {label === "Messages" && unreadMessagesCount > 0 && <i className="sidebar-count">{unreadMessagesCount}</i>}
              {label === "Buyer Requests" && role === "factory" && factoryRequests.length > 0 && <i className="sidebar-count">{factoryRequests.length}</i>}
              {label === "Received Orders" && role === "factory" && storedOrders.filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION").length > 0 && (
                <i className="sidebar-count">{storedOrders.filter((order) => order.status === "PENDING_FACTORY_CONFIRMATION").length}</i>
              )}
              {label === "Received Quotations" && role === "buyer" && storedQuotes.length > 0 && <i className="sidebar-count">{storedQuotes.length}</i>}
              {label === "My Orders" && role === "buyer" && storedOrders.filter((order) => order.status !== "CANCELLED").length > 0 && (
                <i className="sidebar-count">{storedOrders.filter((order) => order.status !== "CANCELLED").length}</i>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom shrink-0">
          <div className="help-card"><span><CircleHelp size={16} /></span><b>Need a hand?</b><small>Our team is here to help you.</small><button onClick={() => setDialog("Contact support")}>Get support <ArrowRight size={12} /></button></div>
          <button className="sidebar-link logout-link" onClick={() => openDialog("Log out of your account?")}><LogOut size={17} /><span>Log out</span></button>
          <div className="sidebar-user">
            <span className="user-avatar">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatarUrl} alt={displayName} className="user-avatar-img" />
              ) : (
                initials(displayName || (role === "buyer" ? "Alex Morgan" : "Samira Rahman"))
              )}
            </span>
            <span><b>{displayName}</b><small>{role === "buyer" ? buyerProfile?.buyerType || "Brand account" : "Factory administrator"}</small></span>
            <MoreHorizontal size={17} />
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-topbar">
          <button className="mobile-menu" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu size={20} /></button>
          <div className="breadcrumbs"><span>{role === "buyer" ? "Buyer" : "Factory"}</span><span>/</span><strong>{activePage}</strong></div>
          <div className="topbar-actions">
            <div ref={searchContainerRef} className={`top-search-wrap ${searchOpen ? "top-search-open" : ""}`}>
              <label
                className="top-search"
                onClick={() => {
                  setNotificationOpen(false);
                  setSearchOpen(true);
                  if (searchInputRef.current && searchInputRef.current.offsetParent === null) {
                    requestAnimationFrame(() => mobileSearchInputRef.current?.focus());
                  }
                }}
              >
                <Search size={15} />
                <input
                  ref={searchInputRef}
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  value={searchQuery}
                  placeholder={role === "buyer" ? "Search factories, requests, orders..." : "Search requests, orders, quotes..."}
                  aria-label="Search dashboard"
                  aria-expanded={searchOpen}
                  aria-controls="workspace-search-results"
                  onFocus={() => {
                    setNotificationOpen(false);
                    setSearchOpen(true);
                  }}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setActiveSearchIndex(0);
                    if (!searchOpen) setSearchOpen(true);
                  }}
                  onKeyDown={handleSearchKeyDown}
                />
                {searchQuery ? (
                  <button
                    type="button"
                    className="top-search-clear"
                    aria-label="Clear search"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setSearchQuery("");
                      setActiveSearchIndex(0);
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <kbd>⌘ K</kbd>
                )}
              </label>
              {searchOpen && (
                <div
                  id="workspace-search-results"
                  className="top-search-popover"
                  role="listbox"
                  aria-label="Search results"
                >
                  <div className="top-search-mobile-bar">
                    <Search size={14} />
                    <input
                      ref={mobileSearchInputRef}
                      type="text"
                      value={searchQuery}
                      placeholder={role === "buyer" ? "Search factories, requests, orders..." : "Search requests, orders, quotes..."}
                      aria-label="Search dashboard"
                      onChange={(event) => {
                        setSearchQuery(event.target.value);
                        setActiveSearchIndex(0);
                      }}
                      onKeyDown={handleSearchKeyDown}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="top-search-clear"
                        aria-label="Clear search"
                        onClick={() => {
                          setSearchQuery("");
                          setActiveSearchIndex(0);
                          mobileSearchInputRef.current?.focus();
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                  <div className="top-search-popover-head">
                    <span>{searchQuery.trim() ? `Results for "${searchQuery.trim()}"` : "Quick navigation"}</span>
                    <small>{searchResults.length} {searchResults.length === 1 ? "match" : "matches"}</small>
                  </div>
                  {searchResults.length > 0 ? (
                    <div className="top-search-results-list">
                      {searchResults.map((result, index) => (
                        <button
                          key={result.id}
                          type="button"
                          role="option"
                          aria-selected={index === activeSearchIndex}
                          className={`top-search-result ${index === activeSearchIndex ? "top-search-result-active" : ""}`}
                          onMouseEnter={() => setActiveSearchIndex(index)}
                          onClick={() => selectSearchResult(result)}
                        >
                          <div className="top-search-result-text">
                            <strong>{result.title}</strong>
                            <small>{result.subtitle}</small>
                          </div>
                          <span className="top-search-result-tag">{result.category}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="top-search-empty">
                      No matching records found for &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  )}
                </div>
              )}
            </div>
            <button
              ref={notificationButtonRef}
              type="button"
              className={`topbar-icon ${notificationOpen ? "topbar-icon-active" : ""}`}
              aria-label={unreadNotificationCount > 0 ? `Notifications (${unreadNotificationCount} unread)` : "Notifications"}
              aria-expanded={notificationOpen}
              onClick={() => {
                setSearchOpen(false);
                setNotificationOpen((current) => !current);
              }}
            >
              <Bell size={18} />
              {unreadNotificationCount > 0 && (
                <span className="topbar-badge" aria-hidden="true">
                  {unreadNotificationCount > 9 ? "9+" : unreadNotificationCount}
                </span>
              )}
            </button>
            <span className="topbar-divider" />
            <button className="topbar-user" onClick={() => navigate("Settings")}>
              <span className="user-avatar">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt={displayName} className="user-avatar-img" />
                ) : (
                  initials(displayName || (role === "buyer" ? "Alex Morgan" : "Samira Rahman"))
                )}
              </span>
              <ChevronDown size={14} />
            </button>
          </div>
          {notificationOpen && (
            <div ref={notificationPopoverRef} className="notification-popover">
              <div>
                <strong>Notifications</strong>
                <div className="notification-header-actions">
                  {unreadNotificationCount > 0 && (
                    <button
                      type="button"
                      className="notification-mark-read"
                      onClick={() => void markAllNotificationsRead()}
                    >
                      Mark read
                    </button>
                  )}
                  <button type="button" aria-label="Close notifications" onClick={() => setNotificationOpen(false)}>
                    <X size={14} />
                  </button>
                </div>
              </div>
              {notificationError && <p className="notification-error">{notificationError}</p>}
              {notificationsLoading && <p className="notification-empty">Loading notifications...</p>}
              {notifications.length === 0 && !notificationsLoading && !notificationError && (
                <p className="notification-empty">You are all caught up. New updates will appear here.</p>
              )}
              {notifications.map((notification) => (
                <button
                  key={notification.id}
                  type="button"
                  className={`notification-entry ${notification.read ? "notification-entry-read" : ""}`}
                  onClick={() => {
                    if (!notification.read) void markNotificationRead(notification);
                    setNotificationOpen(false);
                    let targetPage = "Received Orders";
                    if (notification.type === "CAPACITY_REQUEST") {
                      targetPage = "Received Capacity Requests";
                    } else if (notification.type.startsWith("CAPACITY_")) {
                      targetPage = "Factory-to-Factory";
                    } else if (notification.type === "PRODUCTION_REQUEST") {
                      targetPage = "Buyer Requests";
                    } else if (notification.type === "QUOTATION") {
                      targetPage = "My Quotations";
                    } else if (notification.type === "MESSAGE") {
                      targetPage = "Messages";
                    } else if (
                      notification.type === "CERTIFICATE_APPROVED" ||
                      notification.type === "CERTIFICATE_REJECTED"
                    ) {
                      targetPage = "Verification Documents";
                    }
                    navigate(targetPage);
                  }}
                >
                  <span className={`notification-dot ${notification.read ? "muted-dot" : ""}`} />
                  <span>
                    <b>{notification.title}</b>
                    <small>{notification.body} · {formatChatTimeLabel(notification.createdAt)}</small>
                  </span>
                </button>
              ))}
              <button
                type="button"
                className="notification-all"
                onClick={() => setNotificationOpen(false)}
              >
                Close notifications
              </button>
            </div>
          )}
        </header>
        <main className="workspace-content" key={activePage}>{pageContent()}</main>
        <footer className="workspace-footer"><span>© 2026 TechGarments</span><span><a href="#help">Help center</a><a href="#privacy">Privacy</a><a href="#feedback">Send feedback</a></span></footer>
      </div>
      {selectedOpportunity && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedOpportunity(null); }}>
          <section className="workspace-modal request-details-modal" role="dialog" aria-modal="true" aria-labelledby="opportunity-details-title">
            <button className="modal-close" aria-label="Close opportunity details" onClick={() => setSelectedOpportunity(null)}><X size={17} /></button>
            <span className="modal-icon"><ClipboardList size={21} /></span>
            <h2 id="opportunity-details-title">{selectedOpportunity.product}</h2>
            <p>{selectedOpportunity.id} · Production request from {selectedOpportunity.buyer}</p>
            <div className="request-detail-grid">
              <span><small>Product category</small><b>{selectedOpportunity.category || "Not specified"}</b></span>
              <span><small>Quantity</small><b>{selectedOpportunity.quantity}</b></span>
              <span><small>Fabric</small><b>{selectedOpportunity.fabric || "Not specified"}</b></span>
              <span><small>Manufacturing processes</small><b>{selectedOpportunity.processes?.join(", ") || "Not specified"}</b></span>
              <span><small>Delivery date</small><b>{selectedOpportunity.deadline}</b></span>
              <span><small>Buyer location</small><b>{selectedOpportunity.location}</b></span>
              <span><small>Target budget / unit</small><b>{selectedOpportunity.budget ? `$${selectedOpportunity.budget}` : "Not specified"}</b></span>
              <span><small>Quality requirements</small><b>{selectedOpportunity.quality || "Not specified"}</b></span>
            </div>
            <div className="request-detail-instructions">
              <b>Additional instructions</b>
              <p>{selectedOpportunity.instructions || "No additional instructions provided."}</p>
            </div>
            <div className="request-detail-files">
              <b>Reference files ({selectedOpportunity.referenceFileNames?.length ?? 0})</b>
              {selectedOpportunity.referenceFiles?.length
                ? <div className="request-file-list">{selectedOpportunity.referenceFiles.map((file, index) => <ReferenceFilePreview key={`${file.name}-${file.lastModified}-${index}`} file={file} />)}</div>
                : selectedOpportunity.referenceFileNames?.length
                  ? <><ul>{selectedOpportunity.referenceFileNames.map((name) => <li key={name}>{name}</li>)}</ul><p>File contents are not available in this request preview.</p></>
                  : <p>No reference files were attached to this request.</p>}
            </div>
            <div className="modal-actions">
              <button className="cancel-button" onClick={() => setSelectedOpportunity(null)}>Close</button>
              {(selectedOpportunity.buyerEmail || selectedOpportunity.buyerId) && (
                <button
                  className="cancel-button"
                  onClick={() => openDirectMessage({
                    name: selectedOpportunity.buyer,
                    partnerId: selectedOpportunity.buyerId,
                    partnerEmail: selectedOpportunity.buyerEmail,
                    partnerLocation: selectedOpportunity.location,
                    subject: `RFQ · ${selectedOpportunity.product}`,
                  })}
                >
                  <MessageSquare size={14} /> Message buyer
                </button>
              )}
              <button className="workspace-primary-button" onClick={() => openOpportunityQuote(selectedOpportunity)}>Prepare quotation <ArrowRight size={14} /></button>
            </div>
          </section>
        </div>
      )}
      {dialog && (
        <div className="workspace-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog(); }}>
          <section className="workspace-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
            <button className="modal-close" aria-label="Close dialog" onClick={closeDialog}><X size={17} /></button>
            <span className="modal-icon"><CheckCircle2 size={21} /></span>
            <h2 id="modal-title">{selectedFactory?.name ?? dialog}</h2>
            {selectedFactory ? (
              <>
                <p>Factory information shared for buyer discovery.</p>
                <dl className="factory-profile-modal-details">
                  <div><dt>Location</dt><dd>{[selectedFactory.city, selectedFactory.country].filter(Boolean).join(", ") || "Not provided"}</dd></div>
                  <div><dt>Monthly capacity</dt><dd>{selectedFactory.monthlyCapacity ? `${selectedFactory.monthlyCapacity.toLocaleString()} pcs` : "Not provided"}</dd></div>
                  <div><dt>Processes</dt><dd>{selectedFactory.processes.join(", ") || "Not provided"}</dd></div>
                  <div><dt>Products</dt><dd>{selectedFactory.products.join(", ") || "Not provided"}</dd></div>
                  <div><dt>Website</dt><dd>{selectedFactory.website || "Not provided"}</dd></div>
                  <div><dt>Verification</dt><dd>{selectedFactory.verified ? "Verified" : "Not verified"}</dd></div>
                </dl>
              </>
            ) : (
              <p>
                {dialog === "Quotation sent"
                  ? quoteSyncMessage
                  : logoutConfirmed
                    ? "You will be signed out of your TechGarments workspace."
                    : dialog.startsWith("Send quotation for ")
                      ? "Provide your unit price, estimated lead time and any additional terms for this buyer."
                      : dialog.includes("RFQ-")
                        ? "Request details, production specifications and buyer information will appear here."
                        : "This frontend demo records your selection locally. No information is sent to a server."}
              </p>
            )}
            {dialog.startsWith("Send quotation for ") && <div className="request-form-grid modal-quote-fields"><label className="workspace-field"><span>Price per unit (USD) *</span><input type="number" min="0.01" step="0.01" value={quotePrice} onChange={(event) => setQuotePrice(event.target.value)} placeholder="e.g. 4.25" /></label><label className="workspace-field"><span>Estimated lead time *</span><input type="date" min="2024-01-01" max="2099-12-31" value={quoteLeadTime} onChange={(event) => setQuoteLeadTime(event.target.value)} required /></label><label className="workspace-field quote-terms-field"><span>Additional terms (optional)</span><textarea value={quoteTerms} onChange={(event) => setQuoteTerms(event.target.value)} rows={3} placeholder="Payment terms, shipping details, or other offer notes" /></label></div>}
            {quoteError && dialog.startsWith("Send quotation for ") && <p className="field-error" role="alert">{quoteError}</p>}
            <div className="modal-actions">
              <button className="cancel-button" onClick={closeDialog}>{logoutConfirmed ? "Stay here" : "Close"}</button>
              {selectedFactory && (
                <button className="cancel-button" onClick={() => openMessageForFactory(selectedFactory)}>
                  <MessageSquare size={14} /> Message factory
                </button>
              )}
              <button className="workspace-primary-button" onClick={handleDialogAction} disabled={quoteSaving}>{logoutConfirmed ? "Log out" : dialog.startsWith("Send quotation for ") ? quoteSaving ? "Sending..." : "Send quotation" : "Got it"}<ArrowRight size={14} /></button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
