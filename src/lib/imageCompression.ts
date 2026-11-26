import type { ReceiptPayload } from '../types/schemas';

/**
 * Compresses an uploaded receipt image on the client using an HTML5 Canvas
 * so uploads to Google Apps Script + Google Drive stay fast and lightweight.
 *
 * Strategy:
 * - Scales images down proportionally to fit within `maxDimension` (default 1400px).
 * - Encodes to JPEG at `quality` (default 0.78) to achieve ~100–350 KB receipts.
 * - Returns pure Base64 data (without the `data:image/...;base64,` prefix).
 *
 * @param file - Raw image File selected by the user.
 * @param maxDimension - Maximum width or height in pixels.
 * @param quality - JPEG compression quality (0.1 to 1.0).
 * @returns Promise resolving to a validated `ReceiptPayload`.
 * @throws {Error} When the file cannot be decoded as an image.
 */
export async function compressReceiptImage(
  file: File,
  maxDimension = 1400,
  quality = 0.78
): Promise<ReceiptPayload> {
  const imageUrl = URL.createObjectURL(file);

  try {
    const img = await loadImage(imageUrl);
    const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
    const targetWidth = Math.max(1, Math.round(img.width * scale));
    const targetHeight = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas context unavailable for image compression.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');

    return {
      base64,
      mimeType: 'image/jpeg',
      fileName: file.name.replace(/\.[^.]+$/, '') + '.jpg',
    };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

/**
 * Loads an image from an object URL and resolves once dimensions are ready.
 *
 * @param src - Object URL of the image.
 * @returns Loaded HTMLImageElement.
 */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read the selected image file.'));
    img.src = src;
  });
}
