export interface EncodedAttachmentResult {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export const MAX_ENCODED_FILE_BYTES = 260 * 1024; // ~260 KB dataUrl per file so Firestore 1MB doc limit is safe
export const MAX_TOTAL_DOCUMENT_ATTACHMENT_BYTES = 750 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Unable to read file "${file.name}".`));
      }
    };
    reader.onerror = () => reject(new Error(`Failed to read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function compressImageDataUrl(dataUrl: string, mimeType: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1280;
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outputMime = mimeType === 'image/png' ? 'image/jpeg' : 'image/jpeg';
      let compressed = canvas.toDataURL(outputMime, 0.72);
      if (compressed.length > MAX_ENCODED_FILE_BYTES) {
        compressed = canvas.toDataURL(outputMime, 0.5);
      }
      resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function encodeRequestFile(file: File): Promise<EncodedAttachmentResult> {
  if (!file || !file.name) {
    throw new Error('Invalid file selected.');
  }
  const mimeType = (file.type || 'application/octet-stream').toLowerCase();
  let dataUrl = await readFileAsDataUrl(file);

  if (mimeType.startsWith('image/') && dataUrl.length > 140 * 1024) {
    dataUrl = await compressImageDataUrl(dataUrl, mimeType);
  }

  if (dataUrl.length > MAX_ENCODED_FILE_BYTES) {
    throw new Error(
      `File "${file.name}" is too large (${Math.round(file.size / 1024)} KB). Please keep each file under ~190 KB (or use a compressed image/PDF).`
    );
  }

  const normalizedMime = dataUrl.startsWith('data:image/jpeg')
    ? 'image/jpeg'
    : mimeType;

  return {
    name: file.name.trim().slice(0, 140),
    mimeType: normalizedMime,
    sizeBytes: file.size || dataUrl.length,
    dataUrl,
  };
}

export function dataUrlToBlobUrl(dataUrl: string): string {
  const parts = dataUrl.split(',');
  if (parts.length < 2) return dataUrl;
  const meta = parts[0];
  const base64 = parts[1];
  const mimeMatch = meta.match(/^data:([^;]+);base64/i);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

export function formatFileSizeKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
