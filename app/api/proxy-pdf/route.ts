import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  buildContentDisposition,
  getMimeTypeForFile,
  readCachedFile,
  writeCachedFile,
} from '../../../src/shared/utils/file-cache';

const inFlightFetches = new Map<string, Promise<{ buffer: Buffer; contentType: string } | null>>();

// Helper to recursively find file in a directory
function findFileRecursive(dir: string, targetName: string): string | null {
  try {
    if (!fs.existsSync(dir)) return null;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = findFileRecursive(fullPath, targetName);
        if (found) return found;
      } else if (entry.name === targetName || entry.name.endsWith(`_${targetName}`) || entry.name.toLowerCase().endsWith(targetName.toLowerCase())) {
        return fullPath;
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
  } catch {}
  return null;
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
    const filename = searchParams.get('filename') || 'document.pdf';
    const isDownload = searchParams.get('download') === 'true';

    if (!targetUrl) {
      return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 });
    }

    // Determine extension and MIME type
    const extMatch = (filename.match(/\.([a-zA-Z0-9]+)$/) || targetUrl.match(/\.([a-zA-Z0-9]+)(\?|$)/));
    const ext = extMatch ? extMatch[1].toLowerCase() : 'pdf';
    const mimeMap: Record<string, string> = {
      pdf: 'application/pdf',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      dwg: 'application/acad',
      dxf: 'application/dxf',
      mp4: 'video/mp4',
      webm: 'video/webm',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      xls: 'application/vnd.ms-excel',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      txt: 'text/plain',
      csv: 'text/csv',
    };
    const defaultMime = mimeMap[ext] || 'application/octet-stream';

    // 1. Check if the URL points to a local upload path (relative or absolute URL with /uploads/)
    const uploadsIndex = targetUrl.indexOf('/uploads/');
    const isUploadPath = uploadsIndex !== -1 || targetUrl.startsWith('uploads/') || targetUrl.startsWith('/uploads/');

    if (isUploadPath) {
      const cleanPath = uploadsIndex !== -1 
        ? targetUrl.slice(uploadsIndex + 9).split('?')[0] 
        : targetUrl.replace(/^\/?uploads\//, '').split('?')[0];

      const possibleLocalPaths = [
        path.join(process.cwd(), 'public', 'uploads', cleanPath),
        path.join(process.cwd(), 'uploads', cleanPath),
        path.join(process.cwd(), 'SSA_Backend', 'public', 'uploads', cleanPath),
      ];

      for (const localPath of possibleLocalPaths) {
        if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
          const fileBuffer = fs.readFileSync(localPath);
          return new NextResponse(fileBuffer, {
            status: 200,
            headers: {
              'Content-Type': defaultMime,
              'Content-Disposition': isDownload ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`,
              'Content-Length': String(fileBuffer.length),
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'GET, OPTIONS',
            },
          });
        }
      }

      // Check if file exists recursively in public/uploads by basename
      const baseName = path.basename(cleanPath);
      const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
      const foundPath = findFileRecursive(uploadsDir, baseName);
      if (foundPath && fs.existsSync(foundPath)) {
        const fileBuffer = fs.readFileSync(foundPath);
        return new NextResponse(fileBuffer, {
          status: 200,
          headers: {
            'Content-Type': defaultMime,
            'Content-Disposition': isDownload ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`,
            'Content-Length': String(fileBuffer.length),
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
          },
        });
      }
    }

    // 2. Handle remote URL (e.g. Cloudinary, S3, external storage)
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      // Build candidate URLs to attempt
      const candidateUrls: string[] = [targetUrl];

      // Handle Cloudinary specifics:
      // In Cloudinary, /image/upload/ for non-image assets (PDFs, DOCs) is often blocked by "Restricted Media Types".
      // Converting /image/upload/ to /raw/upload/ allows raw asset downloads without restriction!
      if (targetUrl.includes('res.cloudinary.com')) {
        if (targetUrl.includes('/image/upload/')) {
          candidateUrls.push(targetUrl.replace('/image/upload/', '/raw/upload/'));
        }
        if (targetUrl.startsWith('http://')) {
          const httpsVersion = targetUrl.replace('http://', 'https://');
          candidateUrls.push(httpsVersion);
          if (httpsVersion.includes('/image/upload/')) {
            candidateUrls.push(httpsVersion.replace('/image/upload/', '/raw/upload/'));
          }
        }
      }

      let lastErrorStatus = 502;
      let lastErrorMessage = 'Unknown network or remote fetch failure';

      for (const candUrl of candidateUrls) {
        try {
          const remoteRes = await fetch(candUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
              'Accept': '*/*',
            },
            redirect: 'follow',
          });

          if (remoteRes.ok) {
            const remoteBuffer = await remoteRes.arrayBuffer();
            const detectedContentType = remoteRes.headers.get('content-type') || defaultMime;

            const headers = new Headers();
            headers.set('Content-Type', detectedContentType);
            headers.set('Content-Disposition', isDownload ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`);
            headers.set('Content-Length', String(remoteBuffer.byteLength));
            headers.set('Access-Control-Allow-Origin', '*');
            headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');

            return new NextResponse(remoteBuffer, {
              status: 200,
              headers,
            });
          } else {
            lastErrorStatus = remoteRes.status;
            lastErrorMessage = remoteRes.statusText ? `${remoteRes.status} ${remoteRes.statusText}` : `HTTP ${remoteRes.status}`;
          }
        } catch (fetchErr: any) {
          lastErrorMessage = (fetchErr && (fetchErr.message || fetchErr.toString())) || 'Fetch network failure';
        }
      }

      // If remote fetch failed, check if file exists locally in uploads
      const urlBaseName = path.basename(targetUrl.split('?')[0]);
      let decodedBaseName = '';
      try {
        decodedBaseName = decodeURIComponent(urlBaseName);
      } catch {}
      const namesToCheck = Array.from(new Set([urlBaseName, decodedBaseName, filename].filter(Boolean))) as string[];
      const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
      for (const name of namesToCheck) {
        const found = findFileRecursive(uploadsDir, name);
        if (found && fs.existsSync(found)) {
          const fileBuffer = fs.readFileSync(found);
          return new NextResponse(fileBuffer, {
            status: 200,
            headers: {
              'Content-Type': defaultMime,
              'Content-Disposition': isDownload ? `attachment; filename="${filename}"` : `inline; filename="${filename}"`,
              'Content-Length': String(fileBuffer.length),
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'GET, OPTIONS',
            },
          });
        }
      }

      return NextResponse.json(
        { error: `Remote file fetch failed: ${lastErrorMessage}` },
        { status: lastErrorStatus }
      );
    }

    return NextResponse.json({ error: 'Unsupported URL protocol' }, { status: 400 });
  } catch (err: any) {
    console.error('[proxy-pdf] Proxy error:', err);
    return NextResponse.json({ error: err.message || 'Internal proxy error' }, { status: 500 });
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
