import { useRef, useState } from 'react';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';

export interface UploadedCropImage {
  base64: string;
  mimeType: string;
  previewUrl: string;
}

interface CropPhotoCardProps {
  cropImage: UploadedCropImage | null;
  onImageChange: (image: UploadedCropImage | null) => void;
  disabled?: boolean;
}

const MAX_DIMENSION = 1280;

async function resizeImageFile(file: File): Promise<UploadedCropImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('Selected image is empty.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image format.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
          if (width >= height) {
            height = Math.round((height * MAX_DIMENSION) / width);
            width = MAX_DIMENSION;
          } else {
            width = Math.round((width * MAX_DIMENSION) / height);
            height = MAX_DIMENSION;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not process image.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const base64 = compressedDataUrl.split(',')[1] || '';
        resolve({
          base64,
          mimeType: 'image/jpeg',
          previewUrl: compressedDataUrl,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function CropPhotoCard({
  cropImage,
  onImageChange,
  disabled = false,
}: CropPhotoCardProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [guideImgFailed, setGuideImgFailed] = useState(false);

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setImageError(null);
    if (!file.type.startsWith('image/')) {
      setImageError('Please select a valid photo of your crop or leaf.');
      return;
    }

    try {
      const processed = await resizeImageFile(file);
      onImageChange(processed);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : 'Failed to load image.');
    }
  };

  return (
    <section className="bg-white border border-[#DCE3D7] rounded-3xl p-5 sm:p-6">
      <div className="mb-4">
        <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
          2. Add a Crop Photo (Optional)
        </h2>
        <p className="text-sm text-[#4A594E] mt-0.5">
          Supports Wheat, Cotton, Rice, and Mango — a close-up photo improves accuracy
        </p>
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileSelected}
        className="hidden"
      />

      {!cropImage ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className="min-h-[60px] px-5 py-3.5 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] text-[#124E2A] font-bold text-base flex items-center justify-center gap-3 hover:bg-[#E2EFE0] active:scale-[0.99] transition-all disabled:opacity-50"
            >
              <Camera className="w-6 h-6 shrink-0" />
              <span>Take Photo</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="min-h-[60px] px-5 py-3.5 rounded-2xl bg-[#F7F9F6] border border-[#DCE3D7] text-[#142017] font-bold text-base flex items-center justify-center gap-3 hover:bg-[#EEF2EB] active:scale-[0.99] transition-all disabled:opacity-50"
            >
              <ImagePlus className="w-6 h-6 shrink-0" />
              <span>Upload from Gallery</span>
            </button>
          </div>

          <div className="flex items-center gap-4 p-3 rounded-2xl bg-[#F8FAF6] border border-[#E5EBE1]">
            <div className="w-20 h-16 rounded-xl overflow-hidden shrink-0 bg-[#E6EDE2] flex items-center justify-center">
              {!guideImgFailed ? (
                <img
                  src="/src/assets/images/crop_photo_guide_1796054607408.jpg"
                  alt="Example of holding an affected leaf clearly in daylight"
                  referrerPolicy="no-referrer"
                  onError={() => setGuideImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Camera className="w-6 h-6 text-[#157A3D]" />
              )}
            </div>
            <p className="text-xs sm:text-sm text-[#4A594E] leading-relaxed">
              <strong className="text-[#142017] font-semibold">Tip for a clear photo:</strong>{' '}
              Hold the damaged leaf or stem steady in bright daylight and focus closely on the spots.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative rounded-2xl overflow-hidden border border-[#DCE3D7] bg-[#F3F6F0]">
            <img
              src={cropImage.previewUrl}
              alt="Uploaded crop preview"
              referrerPolicy="no-referrer"
              className="w-full max-h-72 object-cover"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-[#DCE3D7] bg-white text-[#142017] text-sm font-semibold hover:bg-[#F3F6F0] flex items-center justify-center gap-2"
            >
              <ImagePlus className="w-4 h-4" />
              <span>Change Photo</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onImageChange(null)}
              className="min-h-[48px] px-4 py-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-sm font-semibold hover:bg-[#FEE2E2] flex items-center justify-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              <span>Remove</span>
            </button>
          </div>
        </div>
      )}

      {imageError && (
        <p className="mt-3 text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3">
          {imageError}
        </p>
      )}
    </section>
  );
}
