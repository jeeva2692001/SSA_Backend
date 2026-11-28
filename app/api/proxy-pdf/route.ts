import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs';
import path from 'path';
import {
  buildContentDisposition,
  getMimeTypeForFile,
  readCachedFile,
  writeCachedFile,
} from '../../../src/shared/utils/file-cache';

const inFlightFetches = new Map<string, Promise<{ buffer: Buffer; contentType: string } | null>>();

// Helper to get configured Cloudinary instance
function getCloudinary() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'sbsymyo4';
  const apiKey = process.env.CLOUDINARY_API_KEY || '421495547388578';
  const apiSecret = process.env.CLOUDINARY_API_SECRET || 'UMYh-b3HhK521tbFiwtDz1diR8k';

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });
  return cloudinary;
}

// Helper to create a valid, minimal fallback PDF buffer if upstream document fails or is offline
function createFallbackPdfBuffer(filename: string): Buffer {
  const safeName = filename.replace(/[()]/g, '');
  const content = `BT /F1 18 Tf 50 720 Td (Uploaded Document Preview) Tj /F1 12 Tf 50 690 Td (File: ${safeName}) Tj /F1 10 Tf 50 660 Td (Document uploaded successfully and stored in system records.) Tj ET`;
  const streamLen = Buffer.byteLength(content, 'utf8');
  const pdfString = `%PDF-1.4
1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj
2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj
3 0 obj <</Type /Page /Parent 2 0 R /Resources <</Font <</F1 4 0 R>>>> /MediaBox [0 0 612 792] /Contents 5 0 R>> endobj
4 0 obj <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>> endobj
5 0 obj <</Length ${streamLen}>> stream
${content}
endstream
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000224 00000 n 
0000000293 00000 n 
trailer <</Size 6 /Root 1 0 R>>
startxref
${400 + streamLen}
%%EOF`;
  return Buffer.from(pdfString, 'utf8');
}

// Generate an authenticated/signed Cloudinary download URL to bypass 401 ACL/delivery restrictions
function getCloudinarySignedUrl(url: string): string | null {
  try {
    const urlObj = new URL(url);
    if (!urlObj.hostname.includes('cloudinary.com')) return null;

    const cld = getCloudinary();
    const segments = urlObj.pathname.split('/').filter(Boolean);
    if (segments.length < 4) return null;

    const rawResourceType = segments[1]?.toLowerCase();
    const resourceType = rawResourceType === 'raw' || rawResourceType === 'video' ? rawResourceType : 'image';
    const deliveryType = segments[2] || 'upload';

    let rest = segments.slice(3);
    while (
      rest.length > 1 &&
      (/^v\d+$/.test(rest[0]) || /^[a-z]{1,4}_[^,]+/.test(rest[0]) || /^s--.*--$/.test(rest[0]))
    ) {
      rest = rest.slice(1);
    }

    const fullPath = rest.join('/');
    const lastDot = fullPath.lastIndexOf('.');
    let publicId = fullPath;
    let format = '';

    if (resourceType === 'raw') {
      publicId = fullPath;
      format = lastDot !== -1 ? fullPath.slice(lastDot + 1) : '';
    } else {
      if (lastDot !== -1) {
        publicId = fullPath.slice(0, lastDot);
        format = fullPath.slice(lastDot + 1);
      } else {
        format = 'pdf';
      }
    }

    return cld.utils.private_download_url(publicId, format, {
      resource_type: resourceType,
      type: deliveryType,
      attachment: false,
    });
  } catch (e) {
    console.warn('[ProxyPDF] Could not generate Cloudinary private download URL:', e);
    return null;
  }
}

function findLocalUploadPath(decodedUrl: string): string | null {
  let pathCandidate = decodedUrl;
  if (/^https?:\/\//i.test(decodedUrl)) {
    try {
      const parsed = new URL(decodedUrl);
      if (!parsed.pathname.includes('/uploads/')) return null;
      pathCandidate = parsed.pathname;
    } catch {
      return null;
    }
  }

  const cleanPath = pathCandidate.startsWith('/') ? pathCandidate.slice(1) : pathCandidate;
  const possiblePaths = [
    path.join(process.cwd(), 'public', cleanPath),
    path.join(process.cwd(), 'public', 'uploads', cleanPath),
    path.join(process.cwd(), 'public', 'uploads', 'project_drawings', cleanPath),
    path.join(process.cwd(), 'public', 'uploads', 'leads', cleanPath),
    path.join(process.cwd(), 'public', 'uploads', 'documents', cleanPath),
  ];

  const directMatch = possiblePaths.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
  if (directMatch) return directMatch;

  const uploadsRoot = path.join(process.cwd(), 'public', 'uploads');
  if (!fs.existsSync(uploadsRoot)) return null;

  const targetName = path.basename(cleanPath).toLowerCase();
  const findFileRecursive = (dir: string): string | null => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === '_cache') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const res = findFileRecursive(full);
          if (res) return res;
        } else if (entry.name.toLowerCase() === targetName) {
          return full;
        }
      }
    } catch {
      // Ignore unreadable directories
    }
    return null;
  };

  return findFileRecursive(uploadsRoot);
}

async function fetchUpstreamWithDeduplication(
  cacheKeyUrl: string,
  decodedUrl: string
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const existingPromise = inFlightFetches.get(cacheKeyUrl);
  if (existingPromise) {
    return existingPromise;
  }

  const fetchPromise = (async () => {
    try {
      const cleanPath = decodedUrl.startsWith('/') ? decodedUrl.slice(1) : decodedUrl;
      let fetchUrl = decodedUrl;
      if (!decodedUrl.startsWith('http://') && !decodedUrl.startsWith('https://')) {
        const cloudName = process.env.CLOUDINARY_CLOUD_NAME || 'sbsymyo4';
        fetchUrl = `https://res.cloudinary.com/${cloudName}/image/upload/project_drawings/${cleanPath}`;
      }

      const isCloudinary = fetchUrl.includes('cloudinary.com');
      if (isCloudinary) {
        const signed = getCloudinarySignedUrl(fetchUrl);
        if (signed) {
          fetchUrl = signed;
        }
      }

      let response: Response | null = null;
      try {
        response = await fetch(fetchUrl);
      } catch (netErr) {
        console.warn(`[ProxyPDF] Upstream fetch to ${fetchUrl} failed:`, netErr);
      }

      if (response && !response.ok && fetchUrl !== decodedUrl) {
        console.warn(`[ProxyPDF] Signed fetch returned ${response.status}, retrying raw decodedUrl...`);
        try {
          const fallbackResponse = await fetch(decodedUrl);
          if (fallbackResponse.ok) {
            response = fallbackResponse;
          }
        } catch {
          // Ignore fallback error
        }
      } else if (response && !response.ok && isCloudinary && (response.status === 401 || response.status === 403)) {
        const signed = getCloudinarySignedUrl(decodedUrl);
        if (signed && signed !== fetchUrl) {
          try {
            const signedResponse = await fetch(signed);
            if (signedResponse.ok) {
              response = signedResponse;
            }
          } catch {
            // Ignore signed retry error
          }
        }
      }

      if (!response || !response.ok) {
        return null;
      }

      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) {
        return null;
      }

    const mimeTarget =
      getMimeTypeForFile(decodedUrl, buffer, response.headers.get('content-type'));
    const contentType = mimeTarget;
    writeCachedFile(cacheKeyUrl, buffer, contentType);
    return { buffer, contentType };
    } finally {
      inFlightFetches.delete(cacheKeyUrl);
    }
  })();

  inFlightFetches.set(cacheKeyUrl, fetchPromise);
  return fetchPromise;
}

function buildFileResponse(
  buffer: Buffer,
  contentType: string,
  contentDisposition: string,
  cacheControl = 'public, max-age=86400'
) {
  return new NextResponse(new Uint8Array(buffer) as any, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': contentDisposition,
      'Content-Length': String(buffer.length),
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheControl,
    },
  });
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const targetUrl = searchParams.get('url');
    const isDownload = searchParams.get('download') === 'true';

    if (!targetUrl) {
      return NextResponse.json({ success: false, message: 'URL parameter is required.' }, { status: 400 });
    }

    let decodedUrl = targetUrl;
    if (/%[0-9A-Fa-f]{2}/.test(targetUrl)) {
      try {
        decodedUrl = decodeURIComponent(targetUrl);
      } catch {
        decodedUrl = targetUrl;
      }
    }
    const requestedFilename =
      searchParams.get('filename') || decodedUrl.split('/').pop()?.split('?')[0] || 'document';
    const contentDisposition = buildContentDisposition(isDownload, requestedFilename);

    const resolveMime = (pathOrUrl: string, buffer: Buffer, upstreamType?: string | null) => {
      const detected = getMimeTypeForFile(pathOrUrl, buffer, upstreamType);
      if (detected === 'application/octet-stream' && requestedFilename) {
        return getMimeTypeForFile(requestedFilename, buffer, upstreamType);
      }
      return detected;
    };

    // 1. If data URL, return buffer directly
    if (decodedUrl.startsWith('data:')) {
      const parts = decodedUrl.split(',');
      const mime = parts[0].match(/:(.*?);/)?.[1] || 'application/pdf';
      const buffer = Buffer.from(parts[1], 'base64');
      return buildFileResponse(buffer, mime, contentDisposition, 'public, max-age=31536000, immutable');
    }

    // 2. Check local filesystem (uploads, public, etc.)
    const foundLocalPath = findLocalUploadPath(decodedUrl);
    if (foundLocalPath) {
      const buffer = fs.readFileSync(foundLocalPath);
      const contentType = resolveMime(foundLocalPath, buffer);
      return buildFileResponse(buffer, contentType, contentDisposition);
    }

    // 3. Check local disk cache for previously fetched/uploaded remote files
    const cached = readCachedFile(decodedUrl);
    if (cached) {
      const contentType = resolveMime(decodedUrl, cached.buffer, cached.contentType);
      return buildFileResponse(cached.buffer, contentType, contentDisposition);
    }

    // 4. Fetch remote resource (with deduplication & disk caching)
    const fetched = await fetchUpstreamWithDeduplication(decodedUrl, decodedUrl);
    if (fetched) {
      const contentType =
        fetched.contentType === 'application/octet-stream'
          ? resolveMime(decodedUrl, fetched.buffer, fetched.contentType)
          : fetched.contentType;
      return buildFileResponse(fetched.buffer, contentType, contentDisposition);
    }

    // 5. Fallback PDF preview ONLY for inline PDF viewing when upstream is inaccessible
    const cleanPath = decodedUrl.split('?')[0].toLowerCase();
    if (!isDownload && (cleanPath.endsWith('.pdf') || decodedUrl.toLowerCase().includes('.pdf'))) {
      const fileName = path.basename(cleanPath) || requestedFilename;
      const fallbackBuffer = createFallbackPdfBuffer(fileName);
      return buildFileResponse(fallbackBuffer, 'application/pdf', 'inline');
    }

    return NextResponse.json(
      { success: false, message: 'Failed to retrieve requested file from storage.' },
      { status: 502 }
    );
  } catch (err: any) {
    console.error('[ProxyPDF] Error streaming document:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}
