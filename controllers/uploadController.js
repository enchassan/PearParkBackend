import { v2 as cloudinary } from 'cloudinary';

const ALLOWED_FOLDERS = ['peerpark/cnic', 'peerpark/spots'];
const MAX_BASE64_BYTES = 5 * 1024 * 1024; // 5MB limit per Phase-1 spec

const configureCloudinary = () => {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
    api_key: process.env.CLOUDINARY_API_KEY?.trim(),
    api_secret: process.env.CLOUDINARY_API_SECRET?.trim(),
  });
};

export const uploadImage = async (req, res) => {
  try {
    configureCloudinary();

    const { image, folder = 'peerpark/cnic' } = req.body;

    if (
      !image ||
      typeof image !== 'string' ||
      !image.startsWith('data:image/')
    ) {
      return res
        .status(400)
        .json({ message: 'Valid base64 image data URI is required.' });
    }

    const base64Payload = image.split(',')[1] || '';
    const approxBytes = Math.ceil((base64Payload.length * 3) / 4);
    if (approxBytes > MAX_BASE64_BYTES) {
      return res.status(400).json({ message: 'File size exceeds 5MB limit.' });
    }

    const targetFolder = ALLOWED_FOLDERS.includes(folder)
      ? folder
      : 'peerpark/cnic';

    // Right before cloudinary.uploader.upload(...)
    console.log('Cloudinary ENV check:', {
      cloud: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
      hasKey: !!process.env.CLOUDINARY_API_KEY?.trim(),
      hasSecret: !!process.env.CLOUDINARY_API_SECRET?.trim(),
      imagePrefix: image?.slice(0, 35),
      approxKB: Math.round(approxBytes / 1024),
    });

    const result = await cloudinary.uploader.upload(image, {
      folder: targetFolder,
      resource_type: 'image',
      transformation: [{ width: 1200, crop: 'limit', quality: 'auto' }],
    });

    return res.status(201).json({
      message: 'Image uploaded successfully.',
      url: result.secure_url,
      public_id: result.public_id,
    });
  } catch (error) {
    // Inside the catch (error) block
    console.error('Cloudinary FULL error:', error);

    return res.status(500).json({
      message: 'Failed to upload image to Cloudinary.',
      error: error.message,
    });
  }
};
