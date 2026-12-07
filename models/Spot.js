import mongoose from 'mongoose';

const spotSchema = new mongoose.Schema(
  {
    host_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    street_address: {
      type: String,
      required: true,
      trim: true,
    },
    special_instructions: {
      type: String,
      default: '',
      trim: true,
    },
    hourly_rate: {
      type: Number,
      required: true,
      min: 0,
    },
    spot_images: {
      type: [String],
      default: [],
    },
    is_active: {
      type: Boolean,
      default: true,
    },
    spot_status: {
      type: String,
      enum: ['Approved', 'Pending', 'Suspended'],
      default: 'Pending',
    },
    availability: {
      days: {
        type: [String],
        enum: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        default: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      },
      start_hour: {
        type: Number,
        min: 0,
        max: 23,
        default: 0,
      },
      end_hour: {
        type: Number,
        min: 1,
        max: 24,
        default: 24,
      },
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
      },
      coordinates: {
        type: [Number],
        required: true,
      },
    },
  },
  {
    timestamps: true,
  },
);

spotSchema.index({ location: '2dsphere' });

export default mongoose.model('Spot', spotSchema);
