// Fix for Windows DNS EREFUSED on MongoDB Atlas SRV lookup
import dns from 'dns';
dns.setServers(['8.8.8.8', '8.8.4.4']);

import http from 'http';
import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';

import authRoutes from './routes/authRoutes.js';
import spotRoutes from './routes/spotRoutes.js';
import bookingRoutes from './routes/bookingRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import uploadRoutes from './routes/uploadRoutes.js';
import User from './models/User.js';
import Booking from './models/Booking.js';
import { initSocket, emitToUser } from './utils/socket.js';

dotenv.config();

if (!process.env.JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be defined in production.');
}

const app = express();
const ADMIN_EMAIL = (
  process.env.ADMIN_EMAIL ||
  process.env.DEFAULT_ADMIN_EMAIL ||
  'admin@peerpark.com'
).toLowerCase();
const ADMIN_PASSWORD =
  process.env.ADMIN_PASSWORD ||
  process.env.DEFAULT_ADMIN_PASSWORD ||
  'Admin@123';
const ADMIN_NAME =
  process.env.ADMIN_NAME || process.env.DEFAULT_ADMIN_NAME || 'Admin Hassan';

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const seedDefaultAdmin = async () => {
  try {
    const existingAdmin = await User.findOne({ email: ADMIN_EMAIL });
    if (existingAdmin) {
      console.log(`🔐 Admin account already exists for ${ADMIN_EMAIL}`);
      return;
    }

    const password_hash = await bcrypt.hash(ADMIN_PASSWORD, 10);
    await User.create({
      full_name: ADMIN_NAME,
      email: ADMIN_EMAIL,
      password_hash,
      phone_number: '+923000000000',
      role: 'SuperAdmin',
      is_profile_verified: true,
    });

    console.log(`🛡️ Default admin created for ${ADMIN_EMAIL}`);
  } catch (error) {
    console.error('❌ Failed to seed admin account:', error.message);
  }
};

const startBookingExpiryWorker = () => {
  const FIFTEEN_MINS_MS = 15 * 60 * 1000;

  setInterval(async () => {
    try {
      const cutoff = new Date(Date.now() - FIFTEEN_MINS_MS);
      const staleBookings = await Booking.find({
        booking_status: 'Pending',
        createdAt: { $lte: cutoff },
      }).populate('spot_id', 'street_address');

      for (const booking of staleBookings) {
        booking.booking_status = 'Expired';
        await booking.save();

        const address = booking.spot_id?.street_address || 'the parking spot';

        emitToUser(booking.driver_id, 'booking_expired', {
          bookingId: booking._id,
          message: `Host unavailable for ${address}; please choose a different parking spot.`,
        });

        emitToUser(booking.host_id, 'booking_expired', {
          bookingId: booking._id,
          message: `A pending booking request for ${address} expired after 15 minutes.`,
        });
      }

      if (staleBookings.length > 0) {
        console.log(
          `⏱️ Expired ${staleBookings.length} unanswered booking(s).`,
        );
      }
    } catch (err) {
      console.error('❌ Booking expiry worker error:', err.message);
    }
  }, 60 * 1000);
};

mongoose
  .connect(process.env.MONGO_URI)
  .then(async () => {
    console.log('🚀 MongoDB Cluster linked successfully.');
    await seedDefaultAdmin();
  })
  .catch((err) => console.error('❌ Database link failed:', err.message));

app.get('/api/health', (req, res) => {
  res
    .status(200)
    .json({ status: 'online', message: 'PeerPark API Gateway running.' });
});

app.use('/api/auth', authRoutes);
app.use('/api/spots', spotRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/upload', uploadRoutes);

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
initSocket(server);
startBookingExpiryWorker();

server.listen(PORT, '0.0.0.0', () =>
  console.log(`📡 Backend + Socket.io active on port ${PORT} (0.0.0.0)`),
);
