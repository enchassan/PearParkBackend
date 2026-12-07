import express from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import rbacMiddleware from '../middleware/rbacMiddleware.js';
import {
  listSpots,
  getMySpots,
  createSpot,
  updateSpot,
  deleteSpot,
  toggleSpot,
  getNearbySpots,
  getSpotSchedule,
} from '../controllers/spotController.js';

const router = express.Router();
(authMiddleware, listSpots);

// 1. Public discovery & schedule routes
router.get('/nearby', getNearbySpots);
router.get('/:id/schedule', getSpotSchedule);

// 2. Host & authenticated spot management
router.get('/my', authMiddleware, getMySpots);
router.get('', authMiddleware, rbacMiddleware, listSpots);
router.post('/create', authMiddleware, createSpot);
router.patch('/:id', authMiddleware, updateSpot);
router.delete('/:id', authMiddleware, deleteSpot);
router.patch('/:id/toggle', authMiddleware, toggleSpot);

export default router;
