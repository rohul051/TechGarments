import { NextFunction, Response } from 'express';
import { z } from 'zod';
import { CapacityService } from '../services/capacity.service.js';
import { ApiError } from '../middlewares/error.middleware.js';
import type { AuthenticatedRequest } from '../middlewares/auth.middleware.js';

const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optionalPrice = z.number().positive().finite().optional();

export const listingSchema = z.object({
  productCategory: z.string().trim().min(2).max(80),
  productionType: z.enum(['Knit', 'Woven', 'Denim', 'Sweater']),
  totalOfferedCapacity: z.number().int().positive().max(100000000),
  availableProductionLines: z.number().int().positive().max(10000),
  availabilityFrom: dateField,
  availabilityUntil: dateField,
  pricePerPiece: optionalPrice,
  factoryLocation: z.string().trim().min(2).max(160),
  productionCapabilities: z.string().trim().max(3000).default(''),
  machineryAndFacilities: z.string().trim().max(3000).default(''),
  additionalInformation: z.string().trim().max(3000).default(''),
  contactInformation: z.string().trim().max(500).default(''),
  isPublished: z.boolean().default(true),
});

export const requestSchema = z.object({
  capacityListingId: z.string().min(1).max(128),
  productCategory: z.string().trim().min(2).max(80),
  requestedQuantity: z.number().int().positive().max(100000000),
  requestedProductionLines: z.number().int().positive().max(10000),
  proposedPricePerPiece: optionalPrice,
  productionStartDate: dateField,
  deliveryDeadline: dateField,
  technicalRequirements: z.string().trim().max(3000).default(''),
  fabricAndGsmDetails: z.string().trim().max(1000).default(''),
  sizeAndDesignDetails: z.string().trim().max(2000).default(''),
  additionalInstructions: z.string().trim().max(3000).default(''),
});

export const decisionSchema = z.object({
  action: z.enum([
    'accept',
    'reject',
    'negotiate',
    'cancel',
    'acceptNegotiation',
    'declineNegotiation',
    'cancelCollaboration',
  ]),
  proposedQuantity: z.number().int().positive().max(100000000).optional(),
  proposedPricePerPiece: optionalPrice,
  productionStartDate: dateField.optional(),
  deliveryDeadline: dateField.optional(),
  message: z.string().trim().max(1000).optional(),
}).superRefine((value, context) => {
  if (value.action === 'negotiate' &&
      value.proposedQuantity === undefined &&
      value.proposedPricePerPiece === undefined &&
      value.productionStartDate === undefined &&
      value.deliveryDeadline === undefined &&
      !value.message) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Provide at least one revised term or message' });
  }
});

export class CapacityController {
  private static factoryId(req: AuthenticatedRequest) {
    const id = req.user?.uid;
    if (!id) throw ApiError.unauthorized();
    return id;
  }

  static async marketplace(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const verified = req.query.verified;
      const data = await CapacityService.listMarketplace(CapacityController.factoryId(req), {
        factoryName: typeof req.query.factoryName === 'string' ? req.query.factoryName : undefined,
        factoryLocation: typeof req.query.factoryLocation === 'string' ? req.query.factoryLocation : undefined,
        productCategory: typeof req.query.productCategory === 'string' ? req.query.productCategory : undefined,
        productionType: typeof req.query.productionType === 'string' ? req.query.productionType : undefined,
        minimumCapacity: Number(req.query.minimumCapacity) || undefined,
        minimumLines: Number(req.query.minimumLines) || undefined,
        availableFrom: typeof req.query.availableFrom === 'string' ? req.query.availableFrom : undefined,
        availableUntil: typeof req.query.availableUntil === 'string' ? req.query.availableUntil : undefined,
        maximumPrice: Number(req.query.maximumPrice) || undefined,
        verified: verified === 'true' ? true : verified === 'false' ? false : undefined,
      });
      res.status(200).json({ success: true, count: data.length, data });
    } catch (error) {
      next(error);
    }
  }

  static async ownListings(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.listOwnListings(CapacityController.factoryId(req));
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async saveListing(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const input = listingSchema.parse(req.body);
      const id = req.params.id;
      const data = await CapacityService.saveListing(
        CapacityController.factoryId(req),
        { ...input, ...(id ? { id } : {}) }
      );
      res.status(id ? 200 : 201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async removeListing(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      await CapacityService.removeListing(CapacityController.factoryId(req), req.params.id);
      res.status(200).json({ success: true, data: { message: 'Capacity listing removed' } });
    } catch (error) {
      next(error);
    }
  }

  static async createRequest(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const input = requestSchema.parse(req.body);
      const data = await CapacityService.createRequest(CapacityController.factoryId(req), input);
      res.status(201).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async sentRequests(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.listRequests(CapacityController.factoryId(req), 'sent');
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async receivedRequests(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.listRequests(CapacityController.factoryId(req), 'received');
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async decideRequest(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const input = decisionSchema.parse(req.body);
      const data = await CapacityService.decideRequest(
        CapacityController.factoryId(req),
        req.params.id,
        input
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async ownProfile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.getOwnFactoryProfile(req.params.id);
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async collaborations(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.listCollaborations(CapacityController.factoryId(req));
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async notifications(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      const data = await CapacityService.listNotifications(CapacityController.factoryId(req));
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async markNotificationsRead(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    try {
      await CapacityService.markNotificationsRead(CapacityController.factoryId(req));
      res.status(200).json({ success: true, data: { message: 'Notifications marked as read' } });
    } catch (error) {
      next(error);
    }
  }
}
