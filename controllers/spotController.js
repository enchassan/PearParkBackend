import Spot from '../models/Spot.js';
import Booking from '../models/Booking.js';

const DEFAULT_AVAILABILITY = {
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  start_hour: 0,
  end_hour: 24,
};

// 1. List All Spots (Optional: ?mine=true for Host)
export const listSpots = async (req, res) => {
  try {
    const { mine } = req.query;

    const filter = {};
    if (mine === 'true' && req.user?._id) {
      filter.host_id = req.user._id;
    }

    const spots = await Spot.find(filter)
      .populate('host_id', 'full_name email phone_number')
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json({ message: 'Spots fetched successfully.', spots });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to fetch spots.', error: error.message });
  }
};

// 2. Get Host's Own Spots
export const getMySpots = async (req, res) => {
  try {
    if (!req.user || !req.user._id) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const spots = await Spot.find({ host_id: req.user._id }).sort({
      createdAt: -1,
    });
    return res
      .status(200)
      .json({ message: 'Host spots fetched successfully.', spots });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to fetch host spots.', error: error.message });
  }
};

// 3. Create a New Parking Spot
export const createSpot = async (req, res) => {
  try {
    const {
      street_address,
      special_instructions,
      hourly_rate,
      spot_images,
      availability,
      is_active,
      location,
    } = req.body;

    if (!['Host', 'SuperAdmin'].includes(req.user.role)) {
      return res.status(403).json({
        message: 'Only verified Hosts or Admins can create parking spots.',
      });
    }

    if (req.user.role === 'Host' && !req.user.is_profile_verified) {
      return res.status(403).json({
        message:
          'Account pending CNIC verification. An admin must approve your profile before you can list spots.',
      });
    }

    if (
      !street_address ||
      hourly_rate === undefined ||
      !location ||
      !Array.isArray(location.coordinates) ||
      location.coordinates.length !== 2
    ) {
      return res.status(400).json({
        message:
          'street_address, hourly_rate, and valid location coordinates [lng, lat] are required.',
      });
    }

    const parsedLng = Number(location.coordinates[0]);
    const parsedLat = Number(location.coordinates[1]);

    const normalizedAvailability = {
      days:
        Array.isArray(availability?.days) && availability.days.length > 0
          ? availability.days
          : DEFAULT_AVAILABILITY.days,
      start_hour:
        availability?.start_hour !== undefined
          ? Number(availability.start_hour)
          : DEFAULT_AVAILABILITY.start_hour,
      end_hour:
        availability?.end_hour !== undefined
          ? Number(availability.end_hour)
          : DEFAULT_AVAILABILITY.end_hour,
    };

    const spot = await Spot.create({
      host_id: req.user._id,
      street_address: street_address.trim(),
      special_instructions: special_instructions
        ? special_instructions.trim()
        : '',
      hourly_rate: Number(hourly_rate),
      spot_images: Array.isArray(spot_images) ? spot_images : [],
      availability: normalizedAvailability,
      is_active: is_active !== undefined ? Boolean(is_active) : true,
      spot_status: 'Approved',
      location: {
        type: 'Point',
        coordinates: [parsedLng, parsedLat],
      },
    });

    return res
      .status(201)
      .json({ message: 'Spot created successfully.', spot });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to create spot.', error: error.message });
  }
};

// 4. Edit / Update Existing Parking Spot
export const updateSpot = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      street_address,
      special_instructions,
      hourly_rate,
      spot_images,
      availability,
      location,
    } = req.body;

    const spot = await Spot.findById(id);
    if (!spot) {
      return res.status(404).json({ message: 'Spot not found.' });
    }

    if (spot.host_id.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to edit this spot.' });
    }

    if (street_address !== undefined && street_address.trim()) {
      spot.street_address = street_address.trim();
    }
    if (special_instructions !== undefined) {
      spot.special_instructions = special_instructions.trim();
    }
    if (
      hourly_rate !== undefined &&
      !Number.isNaN(Number(hourly_rate)) &&
      Number(hourly_rate) > 0
    ) {
      spot.hourly_rate = Number(hourly_rate);
    }
    if (Array.isArray(spot_images)) {
      spot.spot_images = spot_images;
    }
    if (availability && typeof availability === 'object') {
      spot.availability = {
        days:
          Array.isArray(availability.days) && availability.days.length > 0
            ? availability.days
            : spot.availability?.days || DEFAULT_AVAILABILITY.days,
        start_hour:
          availability.start_hour !== undefined
            ? Number(availability.start_hour)
            : (spot.availability?.start_hour ??
              DEFAULT_AVAILABILITY.start_hour),
        end_hour:
          availability.end_hour !== undefined
            ? Number(availability.end_hour)
            : (spot.availability?.end_hour ?? DEFAULT_AVAILABILITY.end_hour),
      };
    }
    if (
      location &&
      Array.isArray(location.coordinates) &&
      location.coordinates.length === 2
    ) {
      spot.location = {
        type: 'Point',
        coordinates: [
          Number(location.coordinates[0]),
          Number(location.coordinates[1]),
        ],
      };
    }

    await spot.save();
    return res
      .status(200)
      .json({ message: 'Spot updated successfully.', spot });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to update spot.', error: error.message });
  }
};

// 5. Delete Spot
export const deleteSpot = async (req, res) => {
  try {
    const { id } = req.params;
    const spot = await Spot.findById(id);

    if (!spot) {
      return res.status(404).json({ message: 'Spot not found.' });
    }

    if (
      spot.host_id.toString() !== req.user._id.toString() &&
      req.user.role !== 'SuperAdmin'
    ) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to delete this spot.' });
    }

    await spot.deleteOne();

    return res.status(200).json({ message: 'Spot deleted successfully.' });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to delete spot.', error: error.message });
  }
};

// 6. Toggle Spot Visibility (Live / Hidden)
export const toggleSpot = async (req, res) => {
  try {
    const { id } = req.params;
    const spot = await Spot.findById(id);

    if (!spot) {
      return res.status(404).json({ message: 'Spot not found.' });
    }

    if (spot.host_id.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ message: 'You are not authorized to toggle this spot.' });
    }

    spot.is_active = !spot.is_active;
    await spot.save();

    return res.status(200).json({
      message: `Spot is now ${spot.is_active ? 'Active' : 'Inactive'}.`,
      spot,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to toggle spot.', error: error.message });
  }
};

// 7. Geospatial Search ($near query)
export const getNearbySpots = async (req, res) => {
  try {
    const { lat, lng, radius, maxPrice } = req.query;

    if (!lat || !lng) {
      return res
        .status(400)
        .json({ message: 'lat and lng query parameters are required.' });
    }

    const parsedLat = Number(lat);
    const parsedLng = Number(lng);
    const parsedRadius = Number(radius || 15);
    const parsedMaxPrice = Number(maxPrice || Number.MAX_SAFE_INTEGER);

    if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) {
      return res
        .status(400)
        .json({ message: 'lat and lng must be valid numbers.' });
    }

    const spots = await Spot.find({
      location: {
        $near: {
          $geometry: { type: 'Point', coordinates: [parsedLng, parsedLat] },
          $maxDistance: parsedRadius * 1000,
        },
      },
      hourly_rate: { $lte: parsedMaxPrice },
      is_active: true,
      spot_status: 'Approved',
    }).populate('host_id', 'full_name email phone_number');

    const hostIds = [
      ...new Set(spots.map((s) => s.host_id?._id).filter(Boolean)),
    ];
    const ratingStats = await Booking.aggregate([
      {
        $match: {
          host_id: { $in: hostIds },
          booking_status: 'Completed',
          rating: { $gte: 1 },
        },
      },
      {
        $group: {
          _id: '$host_id',
          avgRating: { $avg: '$rating' },
          reviewCount: { $sum: 1 },
        },
      },
    ]);

    const ratingMap = new Map(
      ratingStats.map((r) => [
        r._id.toString(),
        {
          avgRating: Math.round(r.avgRating * 10) / 10,
          reviewCount: r.reviewCount,
        },
      ]),
    );

    const enrichedSpots = spots.map((s) => {
      const obj = s.toObject();
      const stats = obj.host_id?._id
        ? ratingMap.get(obj.host_id._id.toString())
        : null;
      obj.host_rating = stats ? stats.avgRating : null;
      obj.host_review_count = stats ? stats.reviewCount : 0;
      return obj;
    });

    return res.status(200).json({
      message: 'Nearby spots fetched successfully.',
      spots: enrichedSpots,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to fetch nearby spots.', error: error.message });
  }
};

// 8. Get Live Spot Availability Status & Schedule
export const getSpotSchedule = async (req, res) => {
  try {
    const { id } = req.params;
    const now = new Date();

    const activeBooking = await Booking.findOne({
      spot_id: id,
      booking_status: { $in: ['Pending', 'Confirmed', 'Active_Parking'] },
      scheduled_checkout: { $gte: now },
    }).sort({ scheduled_checkout: -1 });

    const upcomingBookings = await Booking.find({
      spot_id: id,
      booking_status: { $in: ['Pending', 'Confirmed', 'Active_Parking'] },
      scheduled_checkout: { $gte: now },
    })
      .select('scheduled_checkin scheduled_checkout booking_status')
      .sort({ scheduled_checkin: 1 });

    if (!activeBooking) {
      return res.status(200).json({
        isOccupied: false,
        badgeText: '🟢 Available Now',
        nextFreeTime: null,
        bookings: upcomingBookings,
      });
    }

    const BUFFER_MS = 15 * 60 * 1000;
    const nextAvailableDate = new Date(
      activeBooking.scheduled_checkout.getTime() + BUFFER_MS,
    );

    const untilTimeStr = activeBooking.scheduled_checkout.toLocaleTimeString(
      [],
      {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      },
    );

    const nextFreeStr = nextAvailableDate.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    return res.status(200).json({
      isOccupied: true,
      badgeText: `⏳ Occupied until ${untilTimeStr}`,
      nextFreeTime: `Earliest slot: ${nextFreeStr}`,
      bookings: upcomingBookings,
    });
  } catch (error) {
    return res
      .status(500)
      .json({ message: 'Failed to fetch schedule.', error: error.message });
  }
};
