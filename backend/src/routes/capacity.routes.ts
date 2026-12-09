import { Router } from 'express';
import { CapacityController } from '../controllers/capacity.controller.js';
import { requireAuth, requireFactoryAccount } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import {
  decisionSchema,
  listingSchema,
  requestSchema,
} from '../controllers/capacity.controller.js';

const router = Router();
router.use(requireAuth, requireFactoryAccount);

router.get('/marketplace', CapacityController.marketplace);
router.get('/listings/mine', CapacityController.ownListings);
router.post('/listings', validate(listingSchema), CapacityController.saveListing);
router.patch('/listings/:id', validate(listingSchema), CapacityController.saveListing);
router.delete('/listings/:id', CapacityController.removeListing);
router.get('/requests/sent', CapacityController.sentRequests);
router.get('/requests/received', CapacityController.receivedRequests);
router.post('/requests', validate(requestSchema), CapacityController.createRequest);
router.post('/requests/:id/respond', validate(decisionSchema), CapacityController.decideRequest);
router.get('/collaborations', CapacityController.collaborations);
router.get('/notifications', CapacityController.notifications);
router.patch('/notifications/read', CapacityController.markNotificationsRead);
router.get('/factories/:id/profile', CapacityController.ownProfile);

export default router;
