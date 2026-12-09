export type CapacityListingStatus =
  | 'AVAILABLE'
  | 'PARTIALLY_BOOKED'
  | 'FULLY_BOOKED'
  | 'EXPIRED';

export type CapacityRequestStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'NEGOTIATION'
  | 'CANCELLED';

export interface FactoryCapacityListing {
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
}

export interface FactoryCollaboration {
  id: string;
  requestId: string;
  capacityListingId: string;
  factoryAId: string;
  factoryBId: string;
  agreedQuantity: number;
  agreedProductionLines: number;
  agreedPricePerPiece?: number;
  productionSchedule: {
    startDate: string;
    deliveryDeadline: string;
  };
  collaborationStatus: 'ACTIVE' | 'CANCELLED' | 'COMPLETED';
  paymentStatus: 'PENDING' | 'IN_PROGRESS' | 'PAID';
  createdAt: string;
  updatedAt: string;
}
