import { emitToUser } from '../utils/socket.js';
import {
  authorizeWalletPayment,
  disburseEscrowPayout,
} from '../services/paymentGatewayService.js';
import Booking from '../models/Booking.js';
import Spot from '../models/Spot.js';
import Payment from '../models/Payment.js';

// 1. List Bookings (Scoped by User Role)
export const listBookings = async (req, res) => {
  try {
    let filter = {};

    if (req.user) {
      if (req.user.role === 'Driver') {
        filter = { driver_id: req.user._id };
      } else if (req.user.role === 'Host') {
        filter = { host_id: req.user._id };
      }
    }

    const bookings = await Booking.find(filter)
      .populate('driver_id', 'full_name email phone_number')
      .populate('host_id', 'full_name email phone_number')
      .populate(
        'spot_id',
        'street_address hourly_rate special_instructions location',
      )
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json({ message: 'Bookings fetched successfully.', bookings });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to fetch bookings.', error: error.message });
  }
};

// 2. Request Booking with Double-Booking Collision Prevention & 15-min Buffer (FR-09)
export const requestBooking = async (req, res) => {
  try {
    const { spot_id, scheduled_checkin, scheduled_checkout } = req.body;

    if (!req.user || !req.user._id) {
      return res
        .status(401)
        .json({ message: 'Authentication required to request a booking.' });
    }

    if (!spot_id || !scheduled_checkin || !scheduled_checkout) {
      return res.status(400).json({
        message:
          'spot_id, scheduled_checkin, and scheduled_checkout are required.',
      });
    }

    const checkinDate = new Date(scheduled_checkin);
    const checkoutDate = new Date(scheduled_checkout);

    if (
      Number.isNaN(checkinDate.getTime()) ||
      Number.isNaN(checkoutDate.getTime())
    ) {
      return res
        .status(400)
        .json({ message: 'Invalid checkin or checkout date format.' });
    }

    if (checkoutDate <= checkinDate) {
      return res
        .status(400)
        .json({ message: 'Checkout time must be after checkin time.' });
    }

    const spot = await Spot.findById(spot_id);
    if (!spot) {
      return res.status(404).json({ message: 'Spot not found.' });
    }

    if (!spot.is_active || spot.spot_status === 'Suspended') {
      return res.status(400).json({
        message: 'This parking spot is currently unavailable for booking.',
      });
    }

    if (spot.host_id.toString() === req.user._id.toString()) {
      return res
        .status(400)
        .json({ message: 'Hosts cannot reserve their own parking space.' });
    }

    // Enforce host's availability calendar block (FR-03)
    if (spot.availability) {
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const reqDay = dayNames[checkinDate.getDay()];
      const allowedDays = spot.availability.days || dayNames;

      if (!allowedDays.includes(reqDay)) {
        return res.status(400).json({
          message: `This spot is not available on ${reqDay}. Available days: ${allowedDays.join(', ')}.`,
        });
      }

      const startHr = spot.availability.start_hour ?? 0;
      const endHr = spot.availability.end_hour ?? 24;
      const reqStartHr = checkinDate.getHours() + checkinDate.getMinutes() / 60;
      const reqEndHr = checkoutDate.getHours() + checkoutDate.getMinutes() / 60;

      if (endHr > startHr && (reqStartHr < startHr || reqEndHr > endHr)) {
        return res.status(400).json({
          message: `This spot only operates between ${String(startHr).padStart(2, '0')}:00 and ${String(endHr).padStart(2, '0')}:00.`,
        });
      }
    }

    const BUFFER_MS = 15 * 60 * 1000;
    const existingBookings = await Booking.find({
      spot_id,
      booking_status: {
        $in: ['Pending', 'Awaiting_Payment', 'Confirmed', 'Active_Parking'],
      },
    });

    const hasCollision = existingBookings.some((b) => {
      const existingStart = new Date(b.scheduled_checkin).getTime();
      const existingEndWithBuffer =
        new Date(b.scheduled_checkout).getTime() + BUFFER_MS;
      const reqStart = checkinDate.getTime();
      const reqEnd = checkoutDate.getTime();
      return reqStart < existingEndWithBuffer && reqEnd > existingStart;
    });

    if (hasCollision) {
      return res.status(409).json({
        message:
          'Slot collision: This spot is occupied or within the 15-minute turnaround buffer. Please choose a later arrival window.',
      });
    }

    const durationHours = Math.max(
      1,
      Math.ceil(
        (checkoutDate.getTime() - checkinDate.getTime()) / (1000 * 60 * 60),
      ),
    );

    const total_fee = durationHours * Number(spot.hourly_rate);

    const booking = await Booking.create({
      spot_id,
      driver_id: req.user._id,
      host_id: spot.host_id,
      scheduled_checkin: checkinDate,
      scheduled_checkout: checkoutDate,
      total_fee,
      booking_status: 'Pending',
    });

    emitToUser(spot.host_id, 'new_booking_request', {
      bookingId: booking._id,
      spotAddress: spot.street_address,
      driverName: req.user.full_name,
      totalFee: booking.total_fee,
      message: `${req.user.full_name} requested ${spot.street_address} (Rs. ${booking.total_fee}).`,
    });

    return res
      .status(201)
      .json({ message: 'Booking request submitted successfully.', booking });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to request booking.', error: error.message });
  }
};

// 3. Respond to Booking (Host Accept -> Awaiting_Payment, Decline -> Declined)
export const respondToBooking = async (req, res) => {
  try {
    const { id } = req.params;
    const { decision } = req.body;

    if (!['Accept', 'Decline'].includes(decision)) {
      return res
        .status(400)
        .json({ message: 'decision must be either Accept or Decline.' });
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (booking.host_id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: 'You are not authorized to respond to this booking.',
      });
    }

    if (booking.booking_status !== 'Pending') {
      return res.status(400).json({
        message: `Cannot respond to a booking that is already ${booking.booking_status}.`,
      });
    }

    booking.booking_status =
      decision === 'Accept' ? 'Awaiting_Payment' : 'Declined';
    await booking.save();

    emitToUser(booking.driver_id, 'booking_status_updated', {
      bookingId: booking._id,
      status: booking.booking_status,
      message:
        decision === 'Accept'
          ? 'Host accepted! Please authorize payment via JazzCash or EasyPaisa to lock escrow and confirm your slot.'
          : 'Your booking request was declined. Please choose another spot.',
    });

    return res.status(200).json({
      message: `Booking ${decision.toLowerCase()}ed successfully.`,
      booking,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to respond to booking.', error: error.message });
  }
};

// 4. Authorize M-Wallet Payment & Lock Escrow (FR-14, FR-15)
export const authorizeBookingPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { payment_gateway, wallet_number, mpin } = req.body;

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (booking.driver_id.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        message: 'You are not authorized to pay for this booking.',
      });
    }

    if (booking.booking_status !== 'Awaiting_Payment') {
      return res.status(400).json({
        message: `Payment is only allowed for bookings awaiting payment (current status: ${booking.booking_status}).`,
      });
    }

    const gatewayResult = await authorizeWalletPayment({
      gateway_provider: payment_gateway || 'EasyPaisa',
      wallet_number,
      mpin,
      amount_pkr: booking.total_fee,
    });

    const platform_commission_fee = Math.round(Number(booking.total_fee) * 0.1);
    const host_net_earnings = Math.max(
      0,
      Number(booking.total_fee) - platform_commission_fee,
    );

    const payment = await Payment.create({
      booking_id: booking._id,
      gateway_provider: gatewayResult.gateway_provider,
      wallet_number: gatewayResult.wallet_number,
      transaction_id: gatewayResult.transaction_id,
      amount_pkr: booking.total_fee,
      platform_commission_fee,
      host_net_earnings,
      escrow_status: 'Escrow_Locked',
    });

    booking.payment_gateway = gatewayResult.gateway_provider;
    booking.transaction_id = gatewayResult.transaction_id;
    booking.booking_status = 'Confirmed';
    await booking.save();

    emitToUser(booking.host_id, 'booking_status_updated', {
      bookingId: booking._id,
      status: 'Confirmed',
      message: `Driver authorized Rs. ${booking.total_fee} via ${gatewayResult.gateway_provider} (Escrow Locked).`,
    });

    return res.status(200).json({
      message: 'Payment authorized and funds locked in escrow.',
      booking,
      payment,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({
      message: error.message || 'Payment authorization failed.',
    });
  }
};

// 5. Driver Check-In (FR-12) - Enforcing Single Active Parking Session
export const checkInBooking = async (req, res) => {
  try {
    const { id } = req.params;

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (booking.driver_id.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to check in this booking.' });
    }

    if (booking.booking_status !== 'Confirmed') {
      return res.status(400).json({
        message: `Only confirmed (escrow-funded) bookings can be checked in (current status: ${booking.booking_status}).`,
      });
    }

    const existingActive = await Booking.findOne({
      driver_id: req.user._id,
      booking_status: 'Active_Parking',
      _id: { $ne: booking._id },
    }).populate('spot_id', 'street_address');

    if (existingActive) {
      return res.status(400).json({
        message: `Active parking in progress: You are currently parked at "${existingActive.spot_id?.street_address || 'another spot'}". You must check out before checking into another space.`,
      });
    }

    booking.actual_checkin = new Date();
    booking.booking_status = 'Active_Parking';
    await booking.save();

    emitToUser(booking.host_id, 'booking_status_updated', {
      bookingId: booking._id,
      status: 'Active_Parking',
      message: 'Driver has checked in to your parking spot.',
    });

    return res
      .status(200)
      .json({ message: 'Driver checked in successfully.', booking });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to check in booking.', error: error.message });
  }
};

// 6. Driver Check-Out & Escrow Settlement (FR-13, FR-15, FR-16)
export const checkOutBooking = async (req, res) => {
  try {
    const { id } = req.params;
    const { rating, review_comment, payment_gateway } = req.body;

    const booking = await Booking.findById(id).populate(
      'spot_id',
      'street_address hourly_rate',
    );
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (booking.driver_id.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to check out this booking.' });
    }

    if (booking.booking_status !== 'Active_Parking') {
      return res.status(400).json({
        message: `Only active parking sessions can be checked out (current status: ${booking.booking_status}).`,
      });
    }

    const now = new Date();
    booking.actual_checkout = now;
    booking.booking_status = 'Completed';

    const scheduledEnd = new Date(booking.scheduled_checkout).getTime();
    const actualEnd = now.getTime();
    const GRACE_PERIOD_MS = 5 * 60 * 1000;
    const PENALTY_RATE_PER_HOUR = 100;

    let overstayHours = 0;
    let overstayFee = 0;

    if (actualEnd > scheduledEnd + GRACE_PERIOD_MS) {
      const overstayDurationMs = actualEnd - scheduledEnd;
      overstayHours = Math.ceil(overstayDurationMs / (1000 * 60 * 60));
      overstayFee = overstayHours * PENALTY_RATE_PER_HOUR;
    }

    booking.overstay_hours = overstayHours;
    booking.overstay_fee = overstayFee;
    booking.total_fee = Number(booking.total_fee || 0) + overstayFee;

    if (rating) booking.rating = Math.min(5, Math.max(1, Number(rating)));
    if (typeof review_comment === 'string')
      booking.review_comment = review_comment.trim();
    if (payment_gateway) booking.payment_gateway = payment_gateway;

    // Settle existing Escrow_Locked payment (or create fallback for older seeded bookings)
    let payment = await Payment.findOne({ booking_id: booking._id });
    const txnId =
      payment?.transaction_id ||
      booking.transaction_id ||
      `TXN-${Date.now().toString().slice(-6)}`;

    const settlement = await disburseEscrowPayout({
      transaction_id: txnId,
      gateway_provider:
        payment?.gateway_provider || booking.payment_gateway || 'EasyPaisa',
      amount_pkr: booking.total_fee,
    });

    if (payment) {
      payment.amount_pkr = booking.total_fee;
      payment.platform_commission_fee = settlement.platform_commission_fee;
      payment.host_net_earnings = settlement.host_net_earnings;
      payment.escrow_status = 'Settled';
      payment.settled_at = settlement.settled_at;
      await payment.save();
    } else {
      payment = await Payment.create({
        booking_id: booking._id,
        gateway_provider: booking.payment_gateway || 'EasyPaisa',
        transaction_id: txnId,
        amount_pkr: booking.total_fee,
        platform_commission_fee: settlement.platform_commission_fee,
        host_net_earnings: settlement.host_net_earnings,
        escrow_status: 'Settled',
        settled_at: settlement.settled_at,
      });
    }

    booking.transaction_id = payment.transaction_id;
    await booking.save();

    emitToUser(booking.host_id, 'booking_status_updated', {
      bookingId: booking._id,
      status: 'Completed',
      message: `Driver checked out. Escrow settled (Net payout: Rs. ${settlement.host_net_earnings}).`,
    });

    return res.status(200).json({
      message: 'Driver checked out and escrow disbursed successfully.',
      booking,
      payment,
      overstay: {
        hours: overstayHours,
        fee: overstayFee,
        isPenalized: overstayFee > 0,
      },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to check out booking.', error: error.message });
  }
};

// 7. Driver Cancel Booking (Refunds Escrow if already Confirmed)
export const cancelBooking = async (req, res) => {
  try {
    const { id } = req.params;

    const booking = await Booking.findById(id);
    if (!booking) {
      return res.status(404).json({ message: 'Booking not found.' });
    }

    if (booking.driver_id.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to cancel this booking.' });
    }

    if (
      !['Pending', 'Awaiting_Payment', 'Confirmed'].includes(
        booking.booking_status,
      )
    ) {
      return res.status(400).json({
        message: `Cannot cancel a booking that is already ${booking.booking_status}.`,
      });
    }

    const wasEscrowFunded = booking.booking_status === 'Confirmed';
    booking.booking_status = 'Cancelled';
    await booking.save();

    if (wasEscrowFunded) {
      await Payment.findOneAndUpdate(
        { booking_id: booking._id, escrow_status: 'Escrow_Locked' },
        { escrow_status: 'Refunded' },
      );
    }

    emitToUser(booking.host_id, 'booking_status_updated', {
      bookingId: booking._id,
      status: 'Cancelled',
      message: 'A driver cancelled their booking request.',
    });

    return res.status(200).json({
      message: wasEscrowFunded
        ? 'Booking cancelled and escrow funds refunded.'
        : 'Booking cancelled successfully.',
      booking,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to cancel booking.', error: error.message });
  }
};
