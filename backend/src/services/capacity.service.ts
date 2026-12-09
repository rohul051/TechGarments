import { db } from '../config/firebase.js';
import { COLLECTIONS } from '../constants/collections.js';
import { ApiError } from '../middlewares/error.middleware.js';
import type {
  CapacityListingStatus,
  CapacityRequest,
  CapacityRequestStatus,
  FactoryCapacityListing,
  FactoryCollaboration,
} from '../types/capacity.types.js';
import type { FactoryProfile } from '../types/user.types.js';

type ListingInput = Omit<
  FactoryCapacityListing,
  | 'id'
  | 'factoryId'
  | 'bookedCapacity'
  | 'availableCapacity'
  | 'bookedProductionLines'
  | 'listingStatus'
  | 'createdAt'
  | 'updatedAt'
> & { id?: string };

type RequestInput = Pick<
  CapacityRequest,
  | 'capacityListingId'
  | 'productCategory'
  | 'requestedQuantity'
  | 'requestedProductionLines'
  | 'proposedPricePerPiece'
  | 'productionStartDate'
  | 'deliveryDeadline'
  | 'technicalRequirements'
  | 'fabricAndGsmDetails'
  | 'sizeAndDesignDetails'
  | 'additionalInstructions'
>;

type CapacityFilters = {
  factoryName?: string;
  factoryLocation?: string;
  productCategory?: string;
  productionType?: string;
  minimumCapacity?: number;
  minimumLines?: number;
  availableFrom?: string;
  availableUntil?: string;
  maximumPrice?: number;
  verified?: boolean;
};

type DecisionInput = {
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

const nowIso = () => new Date().toISOString();
const dateEnd = (date: string) => new Date(`${date}T23:59:59.999Z`).getTime();

function listingStatus(listing: FactoryCapacityListing): CapacityListingStatus {
  if (dateEnd(listing.availabilityUntil) < Date.now()) return 'EXPIRED';
  if (listing.availableCapacity <= 0 ||
      listing.availableProductionLines - listing.bookedProductionLines <= 0) return 'FULLY_BOOKED';
  if (listing.bookedCapacity > 0) return 'PARTIALLY_BOOKED';
  return 'AVAILABLE';
}

function presentListing<T extends FactoryCapacityListing>(listing: T): T {
  const availableCapacity = Math.max(0, listing.totalOfferedCapacity - listing.bookedCapacity);
  return {
    ...listing,
    availableCapacity,
    listingStatus: listingStatus({ ...listing, availableCapacity }),
  };
}

function parseCapacity(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return 0;
  const parsed = Number(value.replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseOrderCapacity(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value);
  if (typeof value !== 'string') return 0;
  const parsed = Number(value.replace(/[^\d]/g, ''));
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function assertDateWindow(from: string, until: string) {
  if (!Number.isFinite(Date.parse(`${from}T00:00:00.000Z`)) ||
      !Number.isFinite(Date.parse(`${until}T00:00:00.000Z`)) ||
      from > until) {
    throw ApiError.badRequest('The availability dates are invalid');
  }
}

function assertProductionWindow(
  listing: FactoryCapacityListing,
  start: string,
  deadline: string
) {
  assertDateWindow(start, deadline);
  if (start < new Date().toISOString().slice(0, 10)) {
    throw ApiError.badRequest('The production start date cannot be in the past');
  }
  if (start < listing.availabilityFrom || deadline > listing.availabilityUntil) {
    throw ApiError.badRequest('The requested production schedule must fit within the listing availability period');
  }
  if (dateEnd(deadline) < Date.now()) {
    throw ApiError.badRequest('The requested delivery deadline has already passed');
  }
}

function assertCapacityAgainstProfile(
  profile: FactoryProfile | undefined,
  listings: FactoryCapacityListing[],
  input: ListingInput,
  bookedCustomerOrders: number,
  excludeId?: string
) {
  const totalCapacity = parseCapacity(profile?.monthlyCapacity);
  const totalLines = Number(profile?.productionLines) || 0;
  const availableFactoryCapacity = Math.max(0, totalCapacity - bookedCustomerOrders);
  if (totalCapacity <= 0 || totalLines <= 0) {
    throw ApiError.badRequest(
      'Set your monthly capacity and production-line count in Factory Capabilities before publishing capacity'
    );
  }
  if (input.totalOfferedCapacity > availableFactoryCapacity) {
    throw ApiError.badRequest(
      `Offered capacity cannot exceed your unbooked factory capacity of ${availableFactoryCapacity} pieces`
    );
  }
  if (input.availableProductionLines > totalLines) {
    throw ApiError.badRequest(`Available production lines cannot exceed your factory total of ${totalLines}`);
  }

  const relevant = listings
    .filter((listing) =>
      listing.id !== excludeId &&
      listing.factoryId === profile?.id &&
      listing.isPublished &&
      dateEnd(listing.availabilityUntil) >= Date.now()
    )
    .map((listing) => ({
      from: listing.availabilityFrom,
      until: listing.availabilityUntil,
      capacity: listing.totalOfferedCapacity,
      lines: listing.availableProductionLines,
    }));

  const points = new Set([input.availabilityFrom, ...relevant.map((item) => item.from)]);
  for (const point of points) {
    if (point < input.availabilityFrom || point > input.availabilityUntil) continue;
    const alreadyOffered = relevant
      .filter((item) => item.from <= point && item.until >= point)
      .reduce((sum, item) => sum + item.capacity, 0);
    const alreadyAllocatedLines = relevant
      .filter((item) => item.from <= point && item.until >= point)
      .reduce((sum, item) => sum + item.lines, 0);
    if (alreadyOffered + input.totalOfferedCapacity > availableFactoryCapacity) {
      throw ApiError.badRequest(
        'This listing overlaps existing published capacity and would exceed your factory capacity'
      );
    }
    if (alreadyAllocatedLines + input.availableProductionLines > totalLines) {
      throw ApiError.badRequest(
        'This listing overlaps existing published capacity and would exceed your available production lines'
      );
    }
  }
}

async function addNotification(
  transaction: FirebaseFirestore.Transaction,
  recipientId: string,
  title: string,
  body: string,
  relatedId: string,
  type: string
) {
  const notificationRef = db.collection(COLLECTIONS.NOTIFICATIONS).doc();
  transaction.set(notificationRef, {
    id: notificationRef.id,
    recipientId,
    title,
    body,
    type,
    relatedId,
    read: false,
    createdAt: nowIso(),
  });
}

async function getListing(id: string): Promise<FactoryCapacityListing> {
  const snapshot = await db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc(id).get();
  if (!snapshot.exists) throw ApiError.notFound('Capacity listing not found');
  return { ...snapshot.data(), id: snapshot.id } as FactoryCapacityListing;
}

export class CapacityService {
  static async listMarketplace(factoryId: string, filters: CapacityFilters = {}) {
    const snapshot = await db
      .collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS)
      .where('isPublished', '==', true)
      .limit(500)
      .get();
    const active = snapshot.docs
      .map((doc) => presentListing({ ...doc.data(), id: doc.id } as FactoryCapacityListing))
      .filter((listing) =>
        listing.factoryId !== factoryId &&
        listing.listingStatus !== 'EXPIRED' &&
        listing.listingStatus !== 'FULLY_BOOKED'
      );

    const profiles = await Promise.all(
      [...new Set(active.map((listing) => listing.factoryId))].map(async (id) => {
        const doc = await db.collection(COLLECTIONS.FACTORIES).doc(id).get();
        return [id, doc.exists ? doc.data() : null] as const;
      })
    );
    const profileById = new Map(profiles);
    const search = (value: string | undefined) => value?.trim().toLowerCase() ?? '';

    return active.flatMap((listing) => {
      const profile = profileById.get(listing.factoryId);
      if (!profile) return [];
      const companyName = String(profile.companyName || profile.fullName || 'Garment factory');
      const location = [profile.city, profile.country].filter(Boolean).join(', ');
      const verified = profile.verified === true;
      if (filters.factoryName && !companyName.toLowerCase().includes(search(filters.factoryName))) return [];
      if (filters.factoryLocation &&
          !`${location} ${listing.factoryLocation}`.toLowerCase().includes(search(filters.factoryLocation))) return [];
      if (filters.productCategory && !listing.productCategory.toLowerCase().includes(search(filters.productCategory))) return [];
      if (filters.productionType && listing.productionType !== filters.productionType) return [];
      if (filters.minimumCapacity && listing.availableCapacity < filters.minimumCapacity) return [];
      if (filters.minimumLines && listing.availableProductionLines - listing.bookedProductionLines < filters.minimumLines) return [];
      if (filters.availableFrom && listing.availabilityUntil < filters.availableFrom) return [];
      if (filters.availableUntil && listing.availabilityFrom > filters.availableUntil) return [];
      if (filters.maximumPrice && (listing.pricePerPiece == null || listing.pricePerPiece > filters.maximumPrice)) return [];
      if (filters.verified !== undefined && verified !== filters.verified) return [];

      return [{
        ...listing,
        factory: {
          id: listing.factoryId,
          companyName,
          city: String(profile.city || ''),
          country: String(profile.country || ''),
          verified,
          products: Array.isArray(profile.products) ? profile.products : [],
          processes: Array.isArray(profile.processes) ? profile.processes : [],
          photoURL: typeof profile.photoURL === 'string'
            ? profile.photoURL
            : typeof profile.coverPhotoURL === 'string' ? profile.coverPhotoURL : '',
        },
      }];
    });
  }

  static async listOwnListings(factoryId: string) {
    const snapshot = await db
      .collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS)
      .where('factoryId', '==', factoryId)
      .get();
    return snapshot.docs.map((doc) => presentListing({ ...doc.data(), id: doc.id } as FactoryCapacityListing));
  }

  static async saveListing(factoryId: string, input: ListingInput): Promise<FactoryCapacityListing> {
    assertDateWindow(input.availabilityFrom, input.availabilityUntil);
    if (input.availabilityUntil < new Date().toISOString().slice(0, 10)) {
      throw ApiError.badRequest('Availability end date must be today or later');
    }

    const listingRef = input.id
      ? db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc(input.id)
      : db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc();
    const profileRef = db.collection(COLLECTIONS.FACTORIES).doc(factoryId);
    const listingsQuery = db
      .collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS)
      .where('factoryId', '==', factoryId);
    const ordersQuery = db.collection(COLLECTIONS.ORDERS).where('factoryId', '==', factoryId);
    const activeRequestsQuery = input.id
      ? db.collection(COLLECTIONS.FACTORY_CAPACITY_REQUESTS)
        .where('capacityListingId', '==', input.id)
      : null;

    const listing = await db.runTransaction(async (transaction) => {
      const [profileSnapshot, listingSnapshot, existingListings, activeRequests, ordersSnapshot] = await Promise.all([
        transaction.get(profileRef),
        input.id ? transaction.get(listingRef) : Promise.resolve(null),
        transaction.get(listingsQuery),
        activeRequestsQuery ? transaction.get(activeRequestsQuery) : Promise.resolve(null),
        transaction.get(ordersQuery),
      ]);
      if (!profileSnapshot.exists) throw ApiError.forbidden('Factory profile is not available');
      if (input.id && (!listingSnapshot?.exists || listingSnapshot.data()?.factoryId !== factoryId)) {
        throw ApiError.notFound('Capacity listing not found');
      }

      const existing = existingListings.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as FactoryCapacityListing);
      const payload: FactoryCapacityListing = {
        ...input,
        id: listingRef.id,
        factoryId,
        bookedCapacity: Number(listingSnapshot?.data()?.bookedCapacity) || 0,
        availableCapacity: 0,
        bookedProductionLines: Number(listingSnapshot?.data()?.bookedProductionLines) || 0,
        listingStatus: 'AVAILABLE',
        createdAt: String(listingSnapshot?.data()?.createdAt || nowIso()),
        updatedAt: nowIso(),
      };
      payload.availableCapacity = payload.totalOfferedCapacity - payload.bookedCapacity;
      if (payload.availableCapacity < 0 ||
          payload.availableProductionLines < payload.bookedProductionLines) {
        throw ApiError.badRequest('Offered capacity or production lines cannot be lower than already reserved amounts');
      }
      const liveRequests = activeRequests?.docs
        .map((doc) => doc.data() as CapacityRequest)
        .filter((request) => ['PENDING', 'NEGOTIATION', 'ACCEPTED'].includes(request.requestStatus)) ?? [];
      if (liveRequests.some((request) => {
        const proposed = request.negotiationDetails;
        const quantity = proposed?.proposedQuantity ?? request.requestedQuantity;
        const startDate = proposed?.productionStartDate ?? request.productionStartDate;
        const deadline = proposed?.deliveryDeadline ?? request.deliveryDeadline;
        const invalidatedUnbookedRequest = request.requestStatus !== 'ACCEPTED' && (
          quantity > payload.availableCapacity ||
          request.requestedProductionLines > payload.availableProductionLines - payload.bookedProductionLines
        );
        return request.productCategory.trim().toLowerCase() !== payload.productCategory.trim().toLowerCase() ||
          startDate < payload.availabilityFrom ||
          deadline > payload.availabilityUntil ||
          invalidatedUnbookedRequest;
      })) {
        throw ApiError.badRequest(
          'Listing category and availability dates must continue to cover all active capacity requests'
        );
      }

      assertCapacityAgainstProfile(
        { ...profileSnapshot.data(), id: profileSnapshot.id } as FactoryProfile,
        existing,
        input,
        ordersSnapshot.docs
          .filter((doc) => doc.data().status === 'CONFIRMED')
          .reduce((sum, doc) => sum + parseOrderCapacity(doc.data().quantity), 0),
        input.id
      );
      payload.listingStatus = listingStatus(payload);
      transaction.set(listingRef, payload);
      return payload;
    });

    return presentListing(listing);
  }

  static async removeListing(factoryId: string, listingId: string) {
    const listingRef = db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc(listingId);
    const requestsQuery = db
      .collection(COLLECTIONS.FACTORY_CAPACITY_REQUESTS)
      .where('capacityListingId', '==', listingId);
    await db.runTransaction(async (transaction) => {
      const [snapshot, requestsSnapshot] = await Promise.all([
        transaction.get(listingRef),
        transaction.get(requestsQuery),
      ]);
      if (!snapshot.exists || snapshot.data()?.factoryId !== factoryId) {
        throw ApiError.notFound('Capacity listing not found');
      }
      if (Number(snapshot.data()?.bookedCapacity) > 0) {
        throw ApiError.badRequest('A listing with reserved capacity cannot be deleted. Cancel the accepted collaboration first.');
      }
      if (requestsSnapshot.docs.some((doc) =>
        ['PENDING', 'NEGOTIATION', 'ACCEPTED'].includes(String(doc.data().requestStatus))
      )) {
        throw ApiError.badRequest('A listing with active capacity requests cannot be deleted');
      }
      transaction.delete(listingRef);
    });
  }

  static async createRequest(factoryId: string, input: RequestInput): Promise<CapacityRequest> {
    const listingRef = db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc(input.capacityListingId);
    const requestRef = db.collection(COLLECTIONS.FACTORY_CAPACITY_REQUESTS).doc();
    const request = await db.runTransaction(async (transaction) => {
      const listingSnapshot = await transaction.get(listingRef);
      if (!listingSnapshot.exists) throw ApiError.notFound('Capacity listing not found');
      const listing = presentListing({ ...listingSnapshot.data(), id: listingSnapshot.id } as FactoryCapacityListing);
      if (listing.factoryId === factoryId) throw ApiError.badRequest('You cannot request capacity from your own factory');
      if (!listing.isPublished || listing.listingStatus === 'EXPIRED' || listing.listingStatus === 'FULLY_BOOKED') {
        throw ApiError.badRequest('This capacity listing is no longer available');
      }
      if (input.productCategory.trim().toLowerCase() !== listing.productCategory.trim().toLowerCase()) {
        throw ApiError.badRequest('The requested product category must match the selected capacity listing');
      }
      if (input.requestedQuantity > listing.availableCapacity ||
          input.requestedProductionLines > listing.availableProductionLines - listing.bookedProductionLines) {
        throw new ApiError(409, 'The requested quantity or production lines exceed current availability');
      }
      assertProductionWindow(listing, input.productionStartDate, input.deliveryDeadline);

      const now = nowIso();
      const payload: CapacityRequest = {
        ...input,
        id: requestRef.id,
        requestingFactoryId: factoryId,
        receivingFactoryId: listing.factoryId,
        requestStatus: 'PENDING',
        createdAt: now,
        updatedAt: now,
      };
      transaction.create(requestRef, payload);
      await addNotification(
        transaction,
        listing.factoryId,
        'New factory capacity request',
        'A factory has sent you a capacity request. Review it in your Factory-to-Factory dashboard.',
        requestRef.id,
        'CAPACITY_REQUEST'
      );
      return payload;
    });
    return request;
  }

  static async listRequests(factoryId: string, side: 'sent' | 'received') {
    const field = side === 'sent' ? 'requestingFactoryId' : 'receivingFactoryId';
    const snapshot = await db
      .collection(COLLECTIONS.FACTORY_CAPACITY_REQUESTS)
      .where(field, '==', factoryId)
      .get();
    const requests = snapshot.docs
      .map((doc) => ({ ...doc.data(), id: doc.id }) as CapacityRequest)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const ids = [...new Set(requests.flatMap((request) => [
      request.requestingFactoryId,
      request.receivingFactoryId,
    ]))];
    const profiles = await Promise.all(ids.map(async (id) => {
      const doc = await db.collection(COLLECTIONS.FACTORIES).doc(id).get();
      const data = doc.data();
      return [id, data ? {
        id,
        companyName: data.companyName || data.fullName || 'Garment factory',
        city: data.city || '',
        country: data.country || '',
      } : null] as const;
    }));
    const profileById = new Map(profiles);
    return requests.map((request) => ({
      ...request,
      requestingFactory: profileById.get(request.requestingFactoryId),
      receivingFactory: profileById.get(request.receivingFactoryId),
    }));
  }

  static async decideRequest(factoryId: string, requestId: string, input: DecisionInput) {
    const requestRef = db.collection(COLLECTIONS.FACTORY_CAPACITY_REQUESTS).doc(requestId);
    const collaborationRef = db.collection(COLLECTIONS.FACTORY_COLLABORATIONS).doc(requestId);
    const result = await db.runTransaction(async (transaction) => {
      const requestSnapshot = await transaction.get(requestRef);
      if (!requestSnapshot.exists) throw ApiError.notFound('Capacity request not found');
      const request = { ...requestSnapshot.data(), id: requestSnapshot.id } as CapacityRequest;
      const isSender = request.requestingFactoryId === factoryId;
      const isReceiver = request.receivingFactoryId === factoryId;
      if (!isSender && !isReceiver) throw ApiError.forbidden('You cannot access this capacity request');

      const listingRef = db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS).doc(request.capacityListingId);
      const listingSnapshot = await transaction.get(listingRef);
      if (!listingSnapshot.exists) throw ApiError.notFound('The capacity listing no longer exists');
      const listing = { ...listingSnapshot.data(), id: listingSnapshot.id } as FactoryCapacityListing;
      const now = nowIso();
      let updated: CapacityRequest;
      let notificationRecipient = isSender ? request.receivingFactoryId : request.requestingFactoryId;
      let notificationTitle = 'Capacity request updated';
      let notificationBody = 'A capacity request was updated.';
      let notificationType = 'CAPACITY_REQUEST_UPDATE';

      if (input.action === 'accept' || input.action === 'acceptNegotiation') {
        const isNegotiated = input.action === 'acceptNegotiation';
        if ((isNegotiated && (!isSender || request.requestStatus !== 'NEGOTIATION')) ||
            (!isNegotiated && (!isReceiver || request.requestStatus !== 'PENDING'))) {
          throw ApiError.badRequest('This request can no longer be accepted in its current state');
        }
        const agreedQuantity = isNegotiated
          ? request.negotiationDetails?.proposedQuantity ?? request.requestedQuantity
          : request.requestedQuantity;
        const agreedPrice = isNegotiated
          ? request.negotiationDetails?.proposedPricePerPiece ?? request.proposedPricePerPiece
          : request.proposedPricePerPiece;
        const startDate = isNegotiated
          ? request.negotiationDetails?.productionStartDate ?? request.productionStartDate
          : request.productionStartDate;
        const deadline = isNegotiated
          ? request.negotiationDetails?.deliveryDeadline ?? request.deliveryDeadline
          : request.deliveryDeadline;
        if (!listing.isPublished || dateEnd(listing.availabilityUntil) < Date.now() ||
            agreedQuantity > listing.totalOfferedCapacity - listing.bookedCapacity ||
            request.requestedProductionLines > listing.availableProductionLines - listing.bookedProductionLines) {
          throw new ApiError(409, 'The requested capacity is no longer available');
        }
        assertProductionWindow(listing, startDate, deadline);
        const [existingCollaboration, factoryProfileSnapshot, factoryListingsSnapshot, customerOrdersSnapshot] =
          await Promise.all([
            transaction.get(collaborationRef),
            transaction.get(db.collection(COLLECTIONS.FACTORIES).doc(request.receivingFactoryId)),
            transaction.get(db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS)
              .where('factoryId', '==', request.receivingFactoryId)),
            transaction.get(db.collection(COLLECTIONS.ORDERS)
              .where('factoryId', '==', request.receivingFactoryId)),
          ]);
        if (existingCollaboration.exists) throw ApiError.badRequest('A collaboration already exists for this request');
        const factoryProfile = factoryProfileSnapshot.data() as FactoryProfile | undefined;
        const factoryCapacity = parseCapacity(factoryProfile?.monthlyCapacity);
        const confirmedOrderCapacity = customerOrdersSnapshot.docs
          .filter((doc) => doc.data().status === 'CONFIRMED')
          .reduce((sum, doc) => sum + parseOrderCapacity(doc.data().quantity), 0);
        const overlappingListings = factoryListingsSnapshot.docs
          .map((doc) => ({ ...doc.data(), id: doc.id }) as FactoryCapacityListing)
          .filter((item) =>
            item.isPublished &&
            item.availabilityFrom <= deadline &&
            item.availabilityUntil >= startDate
          );
        const overlappingCapacity = overlappingListings
          .reduce((sum, item) => sum + item.totalOfferedCapacity, 0);
        const overlappingLines = overlappingListings
          .reduce((sum, item) => sum + item.availableProductionLines, 0);
        const factoryLines = Number(factoryProfile?.productionLines) || 0;
        if (confirmedOrderCapacity + overlappingCapacity > factoryCapacity ||
            overlappingLines > factoryLines) {
          throw new ApiError(
            409,
            'The factory no longer has enough unbooked monthly capacity or production lines for this collaboration'
          );
        }

        updated = {
          ...request,
          requestedQuantity: agreedQuantity,
          proposedPricePerPiece: agreedPrice,
          productionStartDate: startDate,
          deliveryDeadline: deadline,
          requestStatus: 'ACCEPTED',
          updatedAt: now,
        };
        const collaboration: FactoryCollaboration = {
          id: collaborationRef.id,
          requestId,
          capacityListingId: listing.id,
          factoryAId: request.requestingFactoryId,
          factoryBId: request.receivingFactoryId,
          agreedQuantity,
          agreedProductionLines: request.requestedProductionLines,
          ...(agreedPrice !== undefined ? { agreedPricePerPiece: agreedPrice } : {}),
          productionSchedule: { startDate, deliveryDeadline: deadline },
          collaborationStatus: 'ACTIVE',
          paymentStatus: 'PENDING',
          createdAt: now,
          updatedAt: now,
        };
        transaction.update(listingRef, {
          bookedCapacity: listing.bookedCapacity + agreedQuantity,
          availableCapacity: listing.totalOfferedCapacity - listing.bookedCapacity - agreedQuantity,
          bookedProductionLines: listing.bookedProductionLines + request.requestedProductionLines,
          listingStatus: listingStatus({
            ...listing,
            bookedCapacity: listing.bookedCapacity + agreedQuantity,
            availableCapacity: listing.totalOfferedCapacity - listing.bookedCapacity - agreedQuantity,
          }),
          updatedAt: now,
        });
        transaction.create(collaborationRef, collaboration);
        notificationTitle = 'Factory capacity request accepted';
        notificationBody = 'Your capacity request was accepted and a collaboration has been created.';
        notificationType = 'CAPACITY_REQUEST_ACCEPTED';
      } else if (input.action === 'reject') {
        if (!isReceiver || request.requestStatus !== 'PENDING') {
          throw ApiError.badRequest('Only the receiving factory can reject a pending request');
        }
        updated = { ...request, requestStatus: 'REJECTED', updatedAt: now };
        notificationTitle = 'Capacity request declined';
        notificationBody = 'The receiving factory declined your capacity request.';
        notificationType = 'CAPACITY_REQUEST_REJECTED';
      } else if (input.action === 'negotiate') {
        if (!isReceiver || !['PENDING', 'NEGOTIATION'].includes(request.requestStatus)) {
          throw ApiError.badRequest('Only the receiving factory can negotiate an active request');
        }
        const quantity = input.proposedQuantity ?? request.requestedQuantity;
        if (quantity > listing.totalOfferedCapacity - listing.bookedCapacity) {
          throw new ApiError(409, 'The proposed quantity exceeds currently available capacity');
        }
        const startDate = input.productionStartDate ?? request.productionStartDate;
        const deadline = input.deliveryDeadline ?? request.deliveryDeadline;
        assertProductionWindow(listing, startDate, deadline);
        updated = {
          ...request,
          requestStatus: 'NEGOTIATION',
          negotiationDetails: {
            proposedByFactoryId: factoryId,
            proposedAt: now,
            ...(input.proposedQuantity !== undefined ? { proposedQuantity: input.proposedQuantity } : {}),
            ...(input.proposedPricePerPiece !== undefined ? { proposedPricePerPiece: input.proposedPricePerPiece } : {}),
            ...(input.productionStartDate ? { productionStartDate: input.productionStartDate } : {}),
            ...(input.deliveryDeadline ? { deliveryDeadline: input.deliveryDeadline } : {}),
            ...(input.message ? { message: input.message } : {}),
          },
          updatedAt: now,
        };
        notificationTitle = 'A factory proposed new terms';
        notificationBody = input.message || 'Review the revised price, quantity, or production schedule.';
        notificationType = 'CAPACITY_REQUEST_NEGOTIATION';
      } else if (input.action === 'declineNegotiation') {
        if (!isSender || request.requestStatus !== 'NEGOTIATION') {
          throw ApiError.badRequest('Only the requesting factory can decline a negotiation');
        }
        updated = { ...request, requestStatus: 'REJECTED', updatedAt: now };
        notificationTitle = 'Negotiation declined';
        notificationBody = 'The requesting factory declined the proposed terms.';
      } else if (input.action === 'cancel') {
        if (!isSender || request.requestStatus !== 'PENDING') {
          throw ApiError.badRequest('Only the requesting factory can cancel a pending request');
        }
        updated = { ...request, requestStatus: 'CANCELLED', updatedAt: now };
        notificationTitle = 'Capacity request cancelled';
        notificationBody = 'The requesting factory cancelled the pending request.';
        notificationType = 'CAPACITY_REQUEST_CANCELLED';
      } else if (input.action === 'cancelCollaboration') {
        if (request.requestStatus !== 'ACCEPTED') {
          throw ApiError.badRequest('This collaboration cannot be cancelled in its current state');
        }
        const collaborationSnapshot = await transaction.get(collaborationRef);
        if (!collaborationSnapshot.exists ||
            collaborationSnapshot.data()?.collaborationStatus !== 'ACTIVE') {
          throw ApiError.badRequest('There is no active collaboration to cancel');
        }
        const quantity = Number(collaborationSnapshot.data()?.agreedQuantity) || 0;
        const lines = Number(collaborationSnapshot.data()?.agreedProductionLines) || 0;
        transaction.update(listingRef, {
          bookedCapacity: Math.max(0, listing.bookedCapacity - quantity),
          availableCapacity: Math.min(listing.totalOfferedCapacity, listing.totalOfferedCapacity - listing.bookedCapacity + quantity),
          bookedProductionLines: Math.max(0, listing.bookedProductionLines - lines),
          listingStatus: listingStatus({
            ...listing,
            bookedCapacity: Math.max(0, listing.bookedCapacity - quantity),
            availableCapacity: Math.min(listing.totalOfferedCapacity, listing.totalOfferedCapacity - listing.bookedCapacity + quantity),
          }),
          updatedAt: now,
        });
        transaction.update(collaborationRef, {
          collaborationStatus: 'CANCELLED',
          updatedAt: now,
        });
        updated = { ...request, requestStatus: 'CANCELLED', updatedAt: now };
        notificationTitle = 'Factory collaboration cancelled';
        notificationBody = 'An active factory collaboration was cancelled and its reserved capacity was released.';
        notificationType = 'CAPACITY_COLLABORATION_CANCELLED';
      } else {
        throw ApiError.badRequest('Unsupported capacity request action');
      }

      transaction.set(requestRef, updated);
      await addNotification(
        transaction,
        notificationRecipient,
        notificationTitle,
        notificationBody,
        requestId,
        notificationType
      );
      return updated;
    });
    return result;
  }

  static async getOwnFactoryProfile(factoryId: string) {
    const [factorySnapshot, listingsSnapshot] = await Promise.all([
      db.collection(COLLECTIONS.FACTORIES).doc(factoryId).get(),
      db.collection(COLLECTIONS.FACTORY_CAPACITY_LISTINGS)
        .where('factoryId', '==', factoryId)
        .get(),
    ]);
    if (!factorySnapshot.exists) throw ApiError.notFound('Factory profile not found');
    const profile = factorySnapshot.data() || {};
    return {
      id: factoryId,
      companyName: profile.companyName || profile.fullName || 'Garment factory',
      city: profile.city || '',
      country: profile.country || '',
      verified: profile.verified === true,
      products: Array.isArray(profile.products) ? profile.products : [],
      processes: Array.isArray(profile.processes) ? profile.processes : [],
      photoURL: typeof profile.photoURL === 'string'
        ? profile.photoURL
        : typeof profile.coverPhotoURL === 'string' ? profile.coverPhotoURL : '',
      capacityListings: listingsSnapshot.docs
        .map((doc) => presentListing({ ...doc.data(), id: doc.id } as FactoryCapacityListing))
        .filter((listing) => listing.isPublished && listing.listingStatus !== 'EXPIRED'),
    };
  }

  static async listCollaborations(factoryId: string) {
    const [sent, received] = await Promise.all([
      db.collection(COLLECTIONS.FACTORY_COLLABORATIONS).where('factoryAId', '==', factoryId).get(),
      db.collection(COLLECTIONS.FACTORY_COLLABORATIONS).where('factoryBId', '==', factoryId).get(),
    ]);
    return [...sent.docs, ...received.docs].map((doc) => ({ ...doc.data(), id: doc.id }));
  }

  static async listNotifications(factoryId: string) {
    const snapshot = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('recipientId', '==', factoryId)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    return snapshot.docs
      .map((doc) => ({
        id: doc.id,
        title: String(doc.data().title || ''),
        body: String(doc.data().body || ''),
        read: doc.data().read === true,
        createdAt: String(doc.data().createdAt || ''),
      }))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  static async markNotificationsRead(factoryId: string) {
    const snapshot = await db.collection(COLLECTIONS.NOTIFICATIONS)
      .where('recipientId', '==', factoryId)
      .get();
    const unread = snapshot.docs.filter((doc) => doc.data().read !== true);
    if (!unread.length) return;

    const batch = db.batch();
    for (const notification of unread) {
      batch.update(notification.ref, { read: true, readAt: nowIso() });
    }
    await batch.commit();
  }
}
