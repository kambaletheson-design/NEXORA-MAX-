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

  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files are supported.');
  }

  // Animated GIFs cannot be cleanly re-encoded via single-frame Canvas
  if (file.type === 'image/gif') {
    return {
      blob: file,
      mimeType: file.type,
      fileName: file.name,
      originalBytes: file.size,
      optimizedBytes: file.size,
    };
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image file.'));
      el.src = bitmapUrl;
    });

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
        mimeType: file.type,
        fileName: file.name,
        originalBytes: file.size,
        optimizedBytes: file.size,
      };
    }

    ctx.drawImage(img, 0, 0, dstW, dstH);

    const targetMime =
      preferWebp && file.type !== 'image/png'
        ? 'image/webp'
        : file.type === 'image/png'
          ? 'image/png'
          : 'image/jpeg';

    const encode = (mime: string, q: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, q));

    let outBlob = await encode(targetMime, quality);
    let outMime = targetMime;

    // Fallback to JPEG if browser Canvas does not encode WebP
    if (!outBlob || (outMime === 'image/webp' && outBlob.type !== 'image/webp')) {
      outMime = 'image/jpeg';
      outBlob = await encode('image/jpeg', quality);
    }

    if (!outBlob) {
      return {
        blob: file,
        mimeType: file.type,
        fileName: file.name,
        originalBytes: file.size,
        optimizedBytes: file.size,
      };
    }

    // If re-encoding lossless PNG made it larger without resizing, re-encode as JPEG if opaque/larger
    if (outMime === 'image/png' && outBlob.size > file.size && scale === 1) {
      const jpgBlob = await encode('image/jpeg', quality);
      if (jpgBlob && jpgBlob.size < outBlob.size) {
        outBlob = jpgBlob;
        outMime = 'image/jpeg';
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
