import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';

const MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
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

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path: segments } = await context.params;
    if (!Array.isArray(segments) || segments.length === 0) {
      return NextResponse.json({ error: 'File path required' }, { status: 400 });
    }

    const safeSegments = segments
      .map((s) => decodeURIComponent(s))
      .filter((s) => s && s !== '.' && s !== '..' && !s.includes('\\'));

    if (safeSegments.length === 0) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const relPath = safeSegments.join(path.sep);
    const configuredRoot = (process.env.LOCAL_UPLOAD_DIR || '').trim();
    const candidateRoots = [
      ...(configuredRoot ? [path.resolve(configuredRoot)] : []),
      path.join(process.cwd(), 'public', 'uploads'),
      path.join(process.cwd(), 'uploads'),
    ];

    for (const root of candidateRoots) {
      const resolved = path.resolve(root, relPath);
      if (!resolved.startsWith(path.resolve(root))) {
        continue;
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        const fileBuffer = fs.readFileSync(resolved);
        const ext = path.extname(resolved).replace('.', '').toLowerCase();
        const contentType = MIME_MAP[ext] || 'application/octet-stream';
        const fileName = path.basename(resolved);

        return new NextResponse(fileBuffer, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Disposition': `inline; filename="${fileName}"`,
            'Content-Length': String(fileBuffer.length),
            'Cache-Control': 'public, max-age=3600',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
    }

    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  } catch (err) {
    console.error('[uploads] Failed to serve local file:', err);
    return NextResponse.json({ error: 'Failed to serve file' }, { status: 500 });
  }
}

