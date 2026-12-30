import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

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
      }
    }
  } catch {}
  return null;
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

      const configuredUploadsRoot = (process.env.LOCAL_UPLOAD_DIR || '').trim();
      const possibleLocalPaths = [
        ...(configuredUploadsRoot ? [path.join(path.resolve(configuredUploadsRoot), cleanPath)] : []),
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

      // Check if file exists recursively in local uploads directory by basename
      const baseName = path.basename(cleanPath);
      const uploadsDir = configuredUploadsRoot
        ? path.resolve(configuredUploadsRoot)
        : path.join(process.cwd(), 'public', 'uploads');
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
  }
}
