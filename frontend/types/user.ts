export type Role = 'BUYER' | 'FACTORY' | 'ADMIN';

export type BuyerTheme = 'default' | 'light' | 'dark';

export type AdminRole =
  | 'SUPER_ADMIN'
  | 'VERIFICATION_ADMIN'
  | 'OPERATIONS_ADMIN'
  | 'FINANCE_ADMIN'
  | 'SUPPORT_ADMIN';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  adminRole?: AdminRole;
  photoURL?: string;
  theme?: BuyerTheme;
}

export interface BuyerProfileDetails {
  fullName: string;
  email: string;
  phone: string;
  companyName: string;
  buyerType: string;
  country: string;
  website: string;
  photoURL?: string;
  theme?: BuyerTheme;
}

export interface FactoryProfileDetails {
  fullName: string;
  email: string;
  phone: string;
  companyName: string;
  country: string;
  city: string;
  website: string;
  photoURL?: string;
  coverPhotoURL?: string;
  theme?: BuyerTheme;
  monthlyCapacity: number;
  moq: number;
  processes: string[];
  products: string[];
  workerCount?: number;
  productionLines?: number;
  machineInformation?: string;
}

export interface AdminProfileDetails {
  fullName: string;
  email: string;
  phone: string;
  department: string;
  website: string;
  adminRole: AdminRole;
  photoURL?: string;
  theme?: BuyerTheme;
}

export type AdminCurrency = 'USD' | 'EUR' | 'GBP' | 'BDT';
export type AdminIncoterm = 'FOB' | 'CIF' | 'EXW' | 'DDP' | 'CNF';
export type AdminPaymentTerm = '30_70_BL' | 'LC_SIGHT' | 'TT_NET_30' | '50_50_PRE_SHIP';

export interface AdminPlatformSettings {
  // Marketplace & RFQ Rules
  minOrderQuantityFloor: number;
  maxQuotesPerRfq: number;
  rfqValidityDays: number;
  requireTechPackOnRfq: boolean;
  requireVerifiedFactoriesToQuote: boolean;
  autoCloseExpiredRfqs: boolean;
  maintenanceBanner: string;

  // Compliance & Verification
  autoVerifyCompleteFactories: boolean;
  requireAuditBeforeListing: boolean;
  verificationSlaHours: number;
  requiredCertifications: string[];

  // Currency & Payment Terms
  commissionRate: number;
  defaultCurrency: AdminCurrency;
  supportedIncoterms: AdminIncoterm[];
  defaultPaymentTerms: AdminPaymentTerm;
  escrowSampleHoldDays: number;
  requireEscrowOnFirstOrder: boolean;

  updatedAt?: string;
}
