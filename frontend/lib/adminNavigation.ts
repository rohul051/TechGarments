export type AdminNavSectionId =
  | "core-operations"
  | "deals-orders"
  | "execution-finance"
  | "trust-system";

export const ADMIN_NAV_SECTIONS: { id: AdminNavSectionId; label: string }[] = [
  { id: "core-operations", label: "Core Operations" },
  { id: "deals-orders", label: "Deals & Orders" },
  { id: "execution-finance", label: "Execution & Finance" },
  { id: "trust-system", label: "Trust & System" },
];

export interface AdminNavMeta {
  id: string;
  label: string;
  href: string;
  badge?: string | number;
  badgeTone?: "neutral" | "success" | "warning" | "danger";
  section: AdminNavSectionId;
}

export const adminNavigationMeta: AdminNavMeta[] = [
  // Core Operations
  { id: "overview", label: "Overview", href: "/admin/dashboard", section: "core-operations" },
  { id: "factories", label: "Factory Management", href: "/admin/factories", section: "core-operations" },
  { id: "buyers", label: "Buyer Management", href: "/admin/buyers", section: "core-operations" },
  { id: "verifications", label: "Verification Center", href: "/admin/verifications", badgeTone: "warning", section: "core-operations" },
  { id: "resources", label: "Resource Management", href: "/admin/resources", section: "core-operations" },

  // Deals & Orders
  { id: "rfqs", label: "RFQ Management", href: "/admin/rfqs", section: "deals-orders" },
  { id: "quotations", label: "Quotation Management", href: "/admin/quotations", section: "deals-orders" },
  { id: "contracts", label: "Contract Management", href: "/admin/contracts", section: "deals-orders" },
  { id: "orders", label: "Order Management", href: "/admin/orders", section: "deals-orders" },

  // Execution & Finance
  { id: "production", label: "Production Monitoring", href: "/admin/production", section: "execution-finance" },
  { id: "quality-control", label: "Quality Control", href: "/admin/quality-control", section: "execution-finance" },
  { id: "shipments", label: "Shipment Management", href: "/admin/shipments", section: "execution-finance" },
  { id: "payments", label: "Payment Management", href: "/admin/payments", section: "execution-finance" },
  { id: "analytics", label: "Analytics & Reports", href: "/admin/analytics", section: "execution-finance" },

  // Trust & System
  { id: "disputes", label: "Disputes & Complaints", href: "/admin/disputes", badgeTone: "danger", section: "trust-system" },
  { id: "reviews", label: "Reviews & Ratings", href: "/admin/reviews", section: "trust-system" },
  { id: "ai-monitoring", label: "AI Monitoring", href: "/admin/ai-monitoring", badge: "Live", badgeTone: "success", section: "trust-system" },
  { id: "administrators", label: "Admin Management", href: "/admin/administrators", section: "trust-system" },
  { id: "audit-logs", label: "Audit Logs", href: "/admin/audit-logs", section: "trust-system" },
  { id: "settings", label: "Settings", href: "/admin/settings", section: "trust-system" },
];

// Keep /admin/notifications routable from the top navbar Bell popover without rendering it in the sidebar.
export const adminSectionRoutesMeta: AdminNavMeta[] = [
  ...adminNavigationMeta,
  { id: "notifications", label: "Notifications", href: "/admin/notifications", badgeTone: "warning", section: "trust-system" },
];
