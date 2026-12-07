import express from 'express';
import { uploadImage } from '../controllers/uploadController.js';

const router = express.Router();

// Used during Host registration (CNIC) and Spot creation
router.post('/image', uploadImage);

export default router;
