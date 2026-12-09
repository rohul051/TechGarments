import { formatGarmentDate, parseGarmentDate } from "./adminSettings";

export type CertificateType =
  | "BGMEA"
  | "BKMEA"
  | "BSCI"
  | "OEKO-TEX"
  | "GOTS"
  | "Trade License";

export type CertificateReviewStatus = "Pending Review" | "Verified" | "Rejected";

export interface CertificateTypeOption {
  value: CertificateType;
  label: string;
  fullName: string;
  authorityPlaceholder: string;
}

export const CERTIFICATE_TYPE_OPTIONS: CertificateTypeOption[] = [
  {
    value: "BGMEA",
    label: "BGMEA",
    fullName: "BGMEA Membership Certificate",
    authorityPlaceholder: "e.g. Bangladesh Garment Manufacturers and Exporters Association",
  },
  {
    value: "BKMEA",
    label: "BKMEA",
    fullName: "BKMEA Membership Certificate",
    authorityPlaceholder: "e.g. Bangladesh Knitwear Manufacturers and Exporters Association",
  },
  {
    value: "BSCI",
    label: "BSCI",
    fullName: "BSCI Audit Report",
    authorityPlaceholder: "e.g. amfori BSCI / SGS",
  },
  {
    value: "OEKO-TEX",
    label: "OEKO-TEX",
    fullName: "OEKO-TEX® Standard 100",
    authorityPlaceholder: "e.g. Hohenstein / Shirley Technologies",
  },
  {
    value: "GOTS",
    label: "GOTS",
    fullName: "GOTS Organic Textile Certificate",
    authorityPlaceholder: "e.g. Control Union Certifications",
  },
  {
    value: "Trade License",
    label: "Trade License",
    fullName: "Export Trade License",
    authorityPlaceholder: "e.g. Dhaka North City Corporation",
  },
];

export interface VerificationCertificateRecord {
  id: string;
  factoryKey: string;
  factoryEmail: string;
  factoryName: string;
  factoryOwner: string;
  factoryCountry: string;
  certificateType: CertificateType;
  name: string;
  authority: string;
  expiryDate: string; // YYYY-MM-DD
  fileName: string;
  fileType: string;
  fileSize: number;
  fileDataUrl: string;
  reviewStatus: CertificateReviewStatus;
  reviewNotes?: string;
  submittedAt: string;
  reviewedAt?: string;
}

export interface CertificateDisplayState {
  label: "Verified" | "Pending Review" | "Rejected" | "Expired" | "Expiring soon";
  tone: "teal" | "amber" | "rose";
  isExpired: boolean;
  expirySummary: string;
  formattedExpiry: string;
}

export const CERTIFICATE_DB_NAME = "garmentconnect-verification-certificates";
const CERTIFICATE_STORE_NAME = "certificates";
const CERTIFICATE_FALLBACK_KEY = "techgarments_verification_certificates";
export const CERTIFICATE_SYNC_KEY = "techgarments_verification_certificates_sync";
export const CERTIFICATE_UPDATED_EVENT = "garmentconnect:verification-certificates-updated";
export const CERTIFICATE_CHANNEL_NAME = "garmentconnect-verification-certificates";
export const MAX_CERTIFICATE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export function getCertificateDisplayName(type: CertificateType): string {
  return CERTIFICATE_TYPE_OPTIONS.find((opt) => opt.value === type)?.fullName ?? `${type} Certificate`;
}

export function evaluateCertificateStatus(
  expiryDate: string,
  reviewStatus: CertificateReviewStatus,
  referenceDate = new Date(),
): CertificateDisplayState {
  const parsedExpiry = parseGarmentDate(expiryDate);
  const formattedExpiry = formatGarmentDate(expiryDate, expiryDate || "Not specified");

  if (!parsedExpiry) {
    return {
      label: reviewStatus,
      tone:
        reviewStatus === "Verified"
          ? "teal"
          : reviewStatus === "Rejected"
            ? "rose"
            : "amber",
      isExpired: false,
      expirySummary: expiryDate ? `Expires ${formattedExpiry}` : "No expiry date",
      formattedExpiry,
    };
  }

  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  ).getTime();
  const expiryMidnight = new Date(
    parsedExpiry.getFullYear(),
    parsedExpiry.getMonth(),
    parsedExpiry.getDate(),
  ).getTime();
  const diffDays = Math.round((expiryMidnight - todayMidnight) / 86_400_000);

  if (diffDays < 0) {
    return {
      label: "Expired",
      tone: "rose",
      isExpired: true,
      expirySummary: `Expired ${formattedExpiry}`,
      formattedExpiry,
    };
  }

  if (reviewStatus === "Rejected") {
    return {
      label: "Rejected",
      tone: "rose",
      isExpired: false,
      expirySummary: `Expires ${formattedExpiry}`,
      formattedExpiry,
    };
  }

  if (reviewStatus === "Pending Review") {
    return {
      label: "Pending Review",
      tone: "amber",
      isExpired: false,
      expirySummary: `Expires ${formattedExpiry}`,
      formattedExpiry,
    };
  }

  if (diffDays <= 30) {
    return {
      label: "Expiring soon",
      tone: "amber",
      isExpired: false,
      expirySummary: `Expires ${formattedExpiry}`,
      formattedExpiry,
    };
  }

  return {
    label: "Verified",
    tone: "teal",
    isExpired: false,
    expirySummary: `Expires ${formattedExpiry}`,
    formattedExpiry,
  };
}

export function formatCertificateFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function readCertificateFileAsDataUrl(file: File): Promise<string> {
  const mime = (file.type || "").toLowerCase();
  const ext = file.name.toLowerCase();
  const isPdf = mime === "application/pdf" || ext.endsWith(".pdf");
  const isImage =
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif)$/i.test(ext);

  if (!isPdf && !isImage) {
    return Promise.reject(
      new Error("Please upload a PDF document or an image file (PNG, JPG, WebP, GIF)."),
    );
  }
  if (file.size > MAX_CERTIFICATE_FILE_BYTES) {
    return Promise.reject(new Error("Certificate file must be 5 MB or smaller."));
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.length > 0) {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read the selected certificate file."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read the selected certificate file."));
    reader.readAsDataURL(file);
  });
}

function sortCertificatesNewest(
  items: VerificationCertificateRecord[],
): VerificationCertificateRecord[] {
  return [...items].sort((a, b) => (b.submittedAt || "").localeCompare(a.submittedAt || ""));
}

function readFallbackCertificates(): VerificationCertificateRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CERTIFICATE_FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? sortCertificatesNewest(parsed as VerificationCertificateRecord[])
      : [];
  } catch {
    return [];
  }
}

function writeFallbackCertificates(items: VerificationCertificateRecord[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CERTIFICATE_FALLBACK_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota issues when large binaries use IndexedDB
  }
}

function openCertificateDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(CERTIFICATE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CERTIFICATE_STORE_NAME)) {
        db.createObjectStore(CERTIFICATE_STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open certificates store."));
  });
}

function notifyCertificatesUpdated() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CERTIFICATE_SYNC_KEY, String(Date.now()));
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(CERTIFICATE_UPDATED_EVENT));
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(CERTIFICATE_CHANNEL_NAME);
    channel.postMessage("updated");
    channel.close();
  }
}

export async function loadVerificationCertificates(): Promise<VerificationCertificateRecord[]> {
  if (typeof window === "undefined") return [];
  if (typeof indexedDB === "undefined") {
    return readFallbackCertificates();
  }
  try {
    const db = await openCertificateDb();
    return await new Promise<VerificationCertificateRecord[]>((resolve, reject) => {
      const tx = db.transaction(CERTIFICATE_STORE_NAME, "readonly");
      const store = tx.objectStore(CERTIFICATE_STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result)
          ? (req.result as VerificationCertificateRecord[])
          : [];
        resolve(sortCertificatesNewest(rows));
      };
      req.onerror = () => reject(req.error ?? new Error("Failed to read verification certificates."));
      tx.oncomplete = () => db.close();
    });
  } catch {
    return readFallbackCertificates();
  }
}

export async function saveVerificationCertificate(
  record: VerificationCertificateRecord,
): Promise<void> {
  if (typeof window === "undefined") return;
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openCertificateDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CERTIFICATE_STORE_NAME, "readwrite");
        const store = tx.objectStore(CERTIFICATE_STORE_NAME);
        store.put(record);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Failed to save certificate."));
        };
      });
      notifyCertificatesUpdated();
      return;
    } catch {
      // fall through to localStorage fallback
    }
  }
  const current = readFallbackCertificates();
  const next = sortCertificatesNewest([record, ...current.filter((item) => item.id !== record.id)]);
  writeFallbackCertificates(next);
  notifyCertificatesUpdated();
}

export async function updateVerificationCertificateStatus(
  id: string,
  reviewStatus: CertificateReviewStatus,
  reviewNotes?: string,
): Promise<VerificationCertificateRecord | null> {
  if (typeof window === "undefined") return null;
  const existing = (await loadVerificationCertificates()).find((item) => item.id === id);
  if (!existing) return null;
  const updated: VerificationCertificateRecord = {
    ...existing,
    reviewStatus,
    reviewNotes: reviewNotes?.trim() || existing.reviewNotes,
    reviewedAt: new Date().toISOString(),
  };
  await saveVerificationCertificate(updated);
  return updated;
}

export async function deleteVerificationCertificate(id: string): Promise<void> {
  if (typeof window === "undefined") return;
  if (typeof indexedDB !== "undefined") {
    try {
      const db = await openCertificateDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CERTIFICATE_STORE_NAME, "readwrite");
        tx.objectStore(CERTIFICATE_STORE_NAME).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error("Failed to delete certificate."));
        };
      });
      notifyCertificatesUpdated();
      return;
    } catch {
      // fall through
    }
  }
  const current = readFallbackCertificates();
  writeFallbackCertificates(current.filter((item) => item.id !== id));
  notifyCertificatesUpdated();
}

export function subscribeVerificationCertificates(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (
      !event.key ||
      event.key === CERTIFICATE_SYNC_KEY ||
      event.key === CERTIFICATE_FALLBACK_KEY
    ) {
      onChange();
    }
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(CERTIFICATE_UPDATED_EVENT, onChange);
  const channel =
    typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel(CERTIFICATE_CHANNEL_NAME)
      : null;
  if (channel) {
    channel.onmessage = () => onChange();
  }
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(CERTIFICATE_UPDATED_EVENT, onChange);
    channel?.close();
  };
}
