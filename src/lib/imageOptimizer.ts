import { normalizeImageMimeType, SOCIAL_MAX_IMAGE_BYTES } from '../../shared/nexoraSocialEngine';

export interface ImageOptimizeOptions {
  maxDimension?: number;
  quality?: number;
  preferWebp?: boolean;
}

export interface OptimizedImageResult {
  blob: Blob;
  mimeType: string;
  fileName: string;
  originalBytes: number;
  optimizedBytes: number;
}

/**
 * Resizes oversized images on the client via Canvas, strips EXIF/GPS camera metadata,
 * and compresses to WebP (with JPEG fallback) before uploading to Firebase Storage
 * or submitting to OCR — minimizing bandwidth & storage costs on Android phones.
 */
export async function optimizeImageForUpload(
  file: File,
  options: ImageOptimizeOptions = {},
): Promise<OptimizedImageResult> {
  const maxDimension = options.maxDimension ?? 1280;
  const quality = options.quality ?? 0.78;
  const preferWebp = options.preferWebp ?? true;

  if (!file || file.size <= 0) {
    throw new Error('Selected image file is empty.');
  }

  const normalizedMime = normalizeImageMimeType(file.name, file.type);
  if (!normalizedMime.startsWith('image/')) {
    throw new Error('Only image files are supported.');
  }

  // Animated GIFs cannot be cleanly re-encoded via single-frame Canvas
  if (normalizedMime === 'image/gif') {
    return {
      blob: file,
      mimeType: 'image/gif',
      fileName: file.name,
      originalBytes: file.size,
      optimizedBytes: file.size,
    };
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    let img: HTMLImageElement;
    try {
      img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        const timer = setTimeout(() => {
          el.onload = null;
          el.onerror = null;
          reject(new Error('Image decoding timed out.'));
        }, 12000);
        el.onload = () => {
          clearTimeout(timer);
          resolve(el);
        };
        el.onerror = () => {
          clearTimeout(timer);
          reject(new Error('Unable to decode image file.'));
        };
        el.src = bitmapUrl;
      });
    } catch {
      if (file.size > 0 && file.size <= SOCIAL_MAX_IMAGE_BYTES) {
        return {
          blob: file,
          mimeType: normalizedMime,
          fileName: file.name,
          originalBytes: file.size,
          optimizedBytes: file.size,
        };
      }
      throw new Error('Unable to decode or compress image, and the original file exceeds the upload size limit.');
    }

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDimension / Math.max(1, srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        mimeType: normalizedMime,
        fileName: file.name,
        originalBytes: file.size,
        optimizedBytes: file.size,
      };
    }

    ctx.drawImage(img, 0, 0, dstW, dstH);

    const targetMime =
      preferWebp && normalizedMime !== 'image/png'
        ? 'image/webp'
        : normalizedMime === 'image/png'
          ? 'image/png'
          : 'image/jpeg';

    const encode = (mime: string, q: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, q));

    let outBlob = await encode(targetMime, quality);
    let outMime = targetMime;

    // Fallback to JPEG if browser Canvas does not encode WebP
    if (!outBlob || outBlob.size <= 0 || (outMime === 'image/webp' && outBlob.type !== 'image/webp')) {
      outMime = 'image/jpeg';
      outBlob = await encode('image/jpeg', quality);
    }

    if (!outBlob || outBlob.size <= 0) {
      if (file.size <= SOCIAL_MAX_IMAGE_BYTES) {
        return {
          blob: file,
          mimeType: normalizedMime,
          fileName: file.name,
          originalBytes: file.size,
          optimizedBytes: file.size,
        };
      }
      throw new Error('Image compression failed and original file exceeds the 8 MB limit.');
    }

    // If re-encoding lossless PNG made it larger without resizing, re-encode as JPEG if smaller
    if (outMime === 'image/png' && outBlob.size > file.size && scale === 1) {
      const jpgBlob = await encode('image/jpeg', quality);
      if (jpgBlob && jpgBlob.size > 0 && jpgBlob.size < outBlob.size) {
        outBlob = jpgBlob;
        outMime = 'image/jpeg';
      }
    }

    // Ensure compressed image never exceeds Firebase Storage rules limit
    if (outBlob.size > SOCIAL_MAX_IMAGE_BYTES) {
      for (const fallbackQuality of [0.65, 0.5, 0.35]) {
        const smaller = await encode('image/jpeg', fallbackQuality);
        if (smaller && smaller.size > 0) {
          outBlob = smaller;
          outMime = 'image/jpeg';
          if (outBlob.size <= SOCIAL_MAX_IMAGE_BYTES) break;
        }
      }
      if (outBlob.size <= 0) {
        if (file.size > 0 && file.size <= SOCIAL_MAX_IMAGE_BYTES) {
          return {
            blob: file,
            mimeType: normalizedMime,
            fileName: file.name,
            originalBytes: file.size,
            optimizedBytes: file.size,
          };
        }
        throw new Error('Image compression produced an empty file.');
      }
      if (outBlob.size > SOCIAL_MAX_IMAGE_BYTES) {
        throw new Error('Image is still larger than 8 MB after compression. Please choose a smaller photo.');
      }
    }

    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 56) || 'image';
    const ext = outMime === 'image/webp' ? 'webp' : outMime === 'image/png' ? 'png' : 'jpg';

    return {
      blob: outBlob,
      mimeType: outMime,
      fileName: `${baseName}.${ext}`,
      originalBytes: file.size,
      optimizedBytes: outBlob.size,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function fileToOptimizedBase64(
  file: File,
  options: ImageOptimizeOptions = {},
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  const optimized = await optimizeImageForUpload(file, {
    maxDimension: options.maxDimension ?? 1280,
    quality: options.quality ?? 0.8,
    preferWebp: false,
  });

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode optimized image.'));
    reader.readAsDataURL(optimized.blob);
  });

  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
  return {
    dataUrl,
    base64,
    mimeType: optimized.mimeType,
  };
}
