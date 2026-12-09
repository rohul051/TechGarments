import { auth } from '@/lib/firebase';
import { ensureFirebaseAccountSession } from '@/lib/auth';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';

export type CapacityListingStatus = 'AVAILABLE' | 'PARTIALLY_BOOKED' | 'FULLY_BOOKED' | 'EXPIRED';
export type CapacityRequestStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'NEGOTIATION' | 'CANCELLED';

export interface CapacityListing {
  id: string;
  factoryId: string;
  productCategory: string;
  productionType: 'Knit' | 'Woven' | 'Denim' | 'Sweater';
  totalOfferedCapacity: number;
  bookedCapacity: number;
  availableCapacity: number;
  availableProductionLines: number;
  bookedProductionLines: number;
  availabilityFrom: string;
  availabilityUntil: string;
  pricePerPiece?: number;
  factoryLocation: string;
  productionCapabilities: string;
  machineryAndFacilities: string;
  additionalInformation: string;
  contactInformation: string;
  isPublished: boolean;
  listingStatus: CapacityListingStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CapacityFactorySummary {
  id: string;
  companyName: string;
  city: string;
  country: string;
  verified: boolean;
  products: string[];
  processes: string[];
  photoURL: string;
}

export interface MarketplaceListing extends CapacityListing {
  factory: CapacityFactorySummary;
}

export interface CapacityRequest {
  id: string;
  requestingFactoryId: string;
  receivingFactoryId: string;
  capacityListingId: string;
  productCategory: string;
  requestedQuantity: number;
  requestedProductionLines: number;
  proposedPricePerPiece?: number;
  productionStartDate: string;
  deliveryDeadline: string;
  technicalRequirements: string;
  fabricAndGsmDetails: string;
  sizeAndDesignDetails: string;
  additionalInstructions: string;
  requestStatus: CapacityRequestStatus;
  negotiationDetails?: {
    proposedQuantity?: number;
    proposedPricePerPiece?: number;
    productionStartDate?: string;
    deliveryDeadline?: string;
    message?: string;
    proposedByFactoryId: string;
    proposedAt: string;
  };
  createdAt: string;
  updatedAt: string;
  requestingFactory?: Pick<CapacityFactorySummary, 'id' | 'companyName' | 'city' | 'country'> | null;
  receivingFactory?: Pick<CapacityFactorySummary, 'id' | 'companyName' | 'city' | 'country'> | null;
}

export interface CapacityFactoryProfile extends CapacityFactorySummary {
  capacityListings: CapacityListing[];
}

export interface CapacityNotification {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
}

export interface ListingInput {
  productCategory: string;
  productionType: CapacityListing['productionType'];
  totalOfferedCapacity: number;
  availableProductionLines: number;
  availabilityFrom: string;
  availabilityUntil: string;
  pricePerPiece?: number;
  factoryLocation: string;
  productionCapabilities: string;
  machineryAndFacilities: string;
  additionalInformation: string;
  contactInformation: string;
  isPublished: boolean;
}

export type CapacityRequestDecision = {
  action:
    | 'accept'
    | 'reject'
    | 'negotiate'
    | 'cancel'
    | 'acceptNegotiation'
    | 'declineNegotiation'
    | 'cancelCollaboration';
  proposedQuantity?: number;
  proposedPricePerPiece?: number;
  productionStartDate?: string;
  deliveryDeadline?: string;
  message?: string;
};

async function request<T>(path: string, init: RequestInit = {}, email?: string): Promise<T> {
  const firebaseUser = email ? await ensureFirebaseAccountSession(email) : auth.currentUser;
  if (!firebaseUser) throw new Error('A Firebase session could not be established for this factory account.');
  const token = await firebaseUser.getIdToken();
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/capacity${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...init.headers,
      },
    });
  } catch {
    throw new Error(
      `Could not reach the backend at ${API_BASE_URL}. Start it with "npm run dev:backend" and verify NEXT_PUBLIC_API_URL and the backend's allowed frontend origin.`,
    );
  }
  const body = await response.json() as { success?: boolean; data?: T; message?: string };
  if (!response.ok || !body.success || body.data === undefined) {
    throw new Error(body.message || `Capacity request failed (${response.status})`);
  }
  return body.data;
}

function jsonBody(value: unknown): Pick<RequestInit, 'method' | 'body'> {
  return { method: 'POST', body: JSON.stringify(value) };
}

export const factoryCapacityApi = {
  marketplace(filters: Record<string, string>, email?: string) {
    const query = new URLSearchParams(
      Object.entries(filters).filter(([, value]) => value.trim().length > 0),
    );
    return request<MarketplaceListing[]>(`/marketplace${query.size ? `?${query}` : ''}`, {}, email);
  },
  ownListings(email?: string) {
    return request<CapacityListing[]>('/listings/mine', {}, email);
  },
  createListing(input: ListingInput, email?: string) {
    return request<CapacityListing>('/listings', jsonBody(input), email);
  },
  updateListing(id: string, input: ListingInput, email?: string) {
    return request<CapacityListing>(`/listings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }, email);
  },
  deleteListing(id: string, email?: string) {
    return request<{ message: string }>(`/listings/${encodeURIComponent(id)}`, { method: 'DELETE' }, email);
  },
  sentRequests(email?: string) {
    return request<CapacityRequest[]>('/requests/sent', {}, email);
  },
  receivedRequests(email?: string) {
    return request<CapacityRequest[]>('/requests/received', {}, email);
  },
  createRequest(input: Omit<CapacityRequest, 'id' | 'requestingFactoryId' | 'receivingFactoryId' | 'requestStatus' | 'createdAt' | 'updatedAt'>, email?: string) {
    return request<CapacityRequest>('/requests', jsonBody(input), email);
  },
  decide(id: string, decision: CapacityRequestDecision, email?: string) {
    return request<CapacityRequest>(`/requests/${encodeURIComponent(id)}/respond`, jsonBody(decision), email);
  },
  factoryProfile(id: string, email?: string) {
    return request<CapacityFactoryProfile>(`/factories/${encodeURIComponent(id)}/profile`, {}, email);
  },
  notifications(email?: string) {
    return request<CapacityNotification[]>('/notifications', {}, email);
  },
  markNotificationsRead(email?: string) {
    return request<{ message: string }>('/notifications/read', { method: 'PATCH' }, email);
  },
};
