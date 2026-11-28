import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const CACHE_DIR = path.join(process.cwd(), 'public', 'uploads', '_cache');

const EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  rtf: 'application/rtf',
  dwg: 'application/octet-stream',
  dxf: 'application/octet-stream',
  cad: 'application/octet-stream',
  rvt: 'application/octet-stream',
  ifc: 'application/octet-stream',
};

function getCacheKey(url: string): string {
  return crypto.createHash('sha256').update(url.trim()).digest('hex');
}

function getCachePaths(url: string) {
  const key = getCacheKey(url);
  return {
    dataPath: path.join(CACHE_DIR, `${key}.bin`),
    metaPath: path.join(CACHE_DIR, `${key}.json`),
  };
}

export function readCachedFile(url: string): { buffer: Buffer; contentType?: string } | null {
  try {
    const { dataPath, metaPath } = getCachePaths(url);
    if (!fs.existsSync(dataPath)) return null;
    const buffer = fs.readFileSync(dataPath);
    if (!buffer || buffer.length === 0) return null;

    let contentType: string | undefined;
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        contentType = meta?.contentType;
      } catch {
        // Ignore malformed metadata and infer content type from bytes/URL
      }
    }
    return { buffer, contentType };
  } catch {
    return null;
  }
}

export function writeCachedFile(url: string, buffer: Buffer, contentType?: string): void {
  try {
    if (!url || !buffer || buffer.length === 0) return;
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    const { dataPath, metaPath } = getCachePaths(url);
    fs.writeFileSync(dataPath, buffer);
    fs.writeFileSync(
      metaPath,
      JSON.stringify({
        originalUrl: url,
        contentType: contentType || 'application/octet-stream',
        size: buffer.length,
        cachedAt: new Date().toISOString(),
      }),
      'utf8'
    );
  } catch (err) {
    console.warn('[FileCache] Failed to write cache entry:', err);
  }
}

export function getMimeTypeForFile(filePathOrUrl: string, buffer?: Buffer, upstreamType?: string | null): string {
  if (buffer && buffer.length >= 5 && buffer.subarray(0, 5).toString('utf8').startsWith('%PDF')) {
    return 'application/pdf';
  }

  const cleanTarget = filePathOrUrl.split('?')[0].split('#')[0].toLowerCase();
  const extMatch = cleanTarget.match(/\.([a-z0-9]+)$/);
  if (extMatch && EXTENSION_MIME_MAP[extMatch[1]]) {
    return EXTENSION_MIME_MAP[extMatch[1]];
  }

  if (cleanTarget.includes('format=pdf')) {
    return 'application/pdf';
  }

  if (upstreamType && upstreamType !== 'application/octet-stream') {
    return upstreamType;
  }

  return 'application/octet-stream';
}

export function buildContentDisposition(isDownload: boolean, filename: string): string {
  if (!isDownload) return 'inline';
  const cleanName = (filename || 'document').replace(/[\r\n"]/g, '_');
  const asciiFallback = cleanName.replace(/[^\x20-\x7E]/g, '_') || 'document';
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(cleanName)}`;
}

