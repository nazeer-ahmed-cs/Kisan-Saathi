import { useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Camera, ImagePlus, Trash2 } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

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

const MAX_DIMENSION = 1024;
const JPEG_QUALITY = 0.8;

async function resizeImageFile(file: File): Promise<UploadedCropImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تصویر پڑھی نہیں جا سکی۔'));
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        reject(new Error('منتخب تصویر خالی ہے۔'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('تصویر کی قسم درست نہیں ہے۔'));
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
          reject(new Error('تصویر تیار نہیں ہو سکی۔'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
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
  const { isRtl, showUr, showEn, t } = useLanguage();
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
      setImageError(t('براہ کرم فصل کی درست تصویر منتخب کریں۔', 'Please select a valid image file.'));
      return;
    }

    try {
      const processed = await resizeImageFile(file);
      onImageChange(processed);
    } catch (err) {
      setImageError(
        err instanceof Error
          ? err.message
          : t('تصویر لوڈ نہیں ہو سکی۔', 'Could not load the selected photo.')
      );
    }
  };

  return (
    <section className="w-full min-w-0 bg-white border border-[#DCE3D7] rounded-3xl p-4 sm:p-6">
      <div className="mb-4 min-w-0">
        <h2 className="text-lg sm:text-xl font-bold text-[#142017]">
          {t('۲. فصل کی تصویر شامل کریں (اختیاری)', '2. Add Crop Photo (Optional)')}
        </h2>
        {showUr && (
          <p className="text-sm text-[#4A594E] mt-0.5">
            گندم، کپاس، دھان اور آم کے لیے واضح تصویر بہتر تشخیص دیتی ہے
          </p>
        )}
        {showEn && (
          <p dir={isRtl ? 'ltr' : undefined} className="text-xs text-[#6E7D72] text-start mt-0.5">
            Clear daylight photo helps diagnose Wheat, Cotton, Rice &amp; Mango accurately
          </p>
        )}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
            <button
              type="button"
              disabled={disabled}
              onClick={() => cameraInputRef.current?.click()}
              className="min-w-0 min-h-[68px] px-5 py-3.5 rounded-2xl bg-[#EEF5EB] border border-[#C6DBC0] text-[#124E2A] font-bold flex items-center justify-center gap-3 hover:bg-[#E2EFE0] active:scale-[0.99] transition-all disabled:opacity-50"
            >
              <Camera className="w-6 h-6 shrink-0" />
              <span className="text-start min-w-0">
                {showUr && <span className="block text-base">کیمرہ سے تصویر لیں</span>}
                {showEn && (
                  <span className={`block ${showUr ? 'text-xs text-[#157A3D]' : 'text-base'}`}>
                    Take Photo with Camera
                  </span>
                )}
              </span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="min-w-0 min-h-[68px] px-5 py-3.5 rounded-2xl bg-[#F7F9F6] border border-[#DCE3D7] text-[#142017] font-bold flex items-center justify-center gap-3 hover:bg-[#EEF2EB] active:scale-[0.99] transition-all disabled:opacity-50"
            >
              <ImagePlus className="w-6 h-6 shrink-0" />
              <span className="text-start min-w-0">
                {showUr && <span className="block text-base">گیلری سے منتخب کریں</span>}
                {showEn && (
                  <span className={`block ${showUr ? 'text-xs text-[#4A594E]' : 'text-base'}`}>
                    Choose from Gallery
                  </span>
                )}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-3.5 sm:gap-4 p-3.5 rounded-2xl bg-[#F8FAF6] border border-[#E5EBE1] min-w-0">
            <div className="w-16 h-16 sm:w-20 sm:h-16 rounded-xl overflow-hidden shrink-0 bg-[#E6EDE2] flex items-center justify-center">
              {!guideImgFailed ? (
                <motion.img
                  src="/src/assets/images/crop_photo_guide_1796054607408.jpg"
                  alt={t('دن کی روشنی میں متاثرہ پتے کی واضح تصویر', 'Clear daylight close-up leaf photo guide')}
                  referrerPolicy="no-referrer"
                  onError={() => setGuideImgFailed(true)}
                  whileHover={{ scale: 1.08 }}
                  transition={{ duration: 0.3 }}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Camera className="w-6 h-6 text-[#157A3D]" />
              )}
            </div>
            <div className="min-w-0 flex-1 text-xs sm:text-sm text-[#4A594E] leading-relaxed space-y-0.5 break-words">
              {showUr && (
                <p>
                  <strong className="text-[#142017] font-bold">واضح تصویر کا طریقہ:</strong>{' '}
                  متاثرہ پتے یا تنے کو دن کی روشنی میں قریب سے اور صاف فوکس کے ساتھ کھینچیں۔
                </p>
              )}
              {showEn && (
                <p dir={isRtl ? 'ltr' : undefined} className="text-xs text-[#6E7D72] text-start">
                  <strong className="text-[#142017] font-bold">Photo tip:</strong> Hold steady in
                  daylight close to the affected leaf or stem.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 min-w-0">
          <div className="relative rounded-2xl overflow-hidden border border-[#DCE3D7] bg-[#F3F6F0]">
            <motion.img
              key={cropImage.previewUrl}
              src={cropImage.previewUrl}
              alt={t('اپ لوڈ کی گئی فصل کی تصویر', 'Uploaded crop photo')}
              referrerPolicy="no-referrer"
              initial={{ opacity: 0, scale: 1.04 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-h-72 object-cover"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              disabled={disabled}
              onClick={() => galleryInputRef.current?.click()}
              className="flex-1 min-w-[140px] min-h-[48px] px-4 py-3 rounded-2xl border border-[#DCE3D7] bg-white text-[#142017] text-sm font-bold hover:bg-[#F3F6F0] flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ImagePlus className="w-4 h-4 shrink-0" />
              <span>{t('تصویر تبدیل کریں', 'Change Photo')}</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onImageChange(null)}
              className="min-h-[48px] px-5 py-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-sm font-bold hover:bg-[#FEE2E2] flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>{t('ہٹائیں', 'Remove')}</span>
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
