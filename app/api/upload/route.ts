import { NextRequest, NextResponse } from 'next/server';
import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs';
import path from 'path';
import { authMiddleware } from '../../../src/modules/auth/middlewares/auth.middleware';
import { RbacService } from '../../../src/modules/rbac/services/rbac.service';
import { getMimeTypeForFile, writeCachedFile } from '../../../src/shared/utils/file-cache';

const rbacService = new RbacService();

// Helper to determine if Cloudinary is explicitly enabled
function shouldUseCloudinary(): boolean {
  if ((process.env.STORAGE_DRIVER || '').toLowerCase() === 'local') {
    return false;
  }
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
  );
}

// Helper to get configured Cloudinary instance
function getCloudinary() {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return cloudinary;
}

function getLocalUploadsRoot(): string {
  const configured = (process.env.LOCAL_UPLOAD_DIR || '').trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), 'public', 'uploads');
}

export async function POST(req: NextRequest) {
  return await authMiddleware(req, async (user: any) => {
    try {
      if ((user?.role || '').trim() === 'Client') {
        return NextResponse.json({ success: false, message: 'Access Denied: Clients are not permitted to upload files.' }, { status: 403 });
      }
      const canCreate = await rbacService.checkUserPermission(user, 'Create');
      const canUpdate = await rbacService.checkUserPermission(user, 'Update');
      if (!canCreate && !canUpdate) {
        return NextResponse.json({ success: false, message: 'Access Denied: Your role lacks file upload permissions.' }, { status: 403 });
      }
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      const targetFolder = (formData.get('folder') as string) || process.env.CLOUDINARY_FOLDER || 'project_drawings';

      if (!file) {
        return NextResponse.json({ success: false, message: 'No file provided.' }, { status: 400 });
      }

      // File Format Validation (BUG-028: Reject unsupported executable, script, and archive files)
      const fileNameLower = file.name.toLowerCase();
      const fileExt = fileNameLower.split('.').pop() || '';
      const DISALLOWED_EXTENSIONS = ['exe', 'msi', 'bat', 'cmd', 'sh', 'bin', 'js', 'ts', 'vbs', 'ps1', 'zip', 'rar', 'tar', 'gz', '7z', 'iso', 'dll', 'jar', 'scr', 'apk', 'app'];
      const ALLOWED_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt', 'rtf', 'dwg', 'dxf', 'cad', 'rvt', 'ifc', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'];

      if (DISALLOWED_EXTENSIONS.includes(fileExt) || !ALLOWED_EXTENSIONS.includes(fileExt)) {
        return NextResponse.json({
          success: false,
          message: `Unsupported file format (.${fileExt}). Executable, script, and archive files (.exe, .msi, .bat, .js, .zip) are not permitted. Supported document formats: PDF, DOC, DOCX, XLS, XLSX, DWG, PNG, JPG.`
        }, { status: 400 });
      }

      // Photograph Folder Restriction (BUG-036: TC-SSA-DOC-SITE-043)
      if (targetFolder.includes('site_photos')) {
        const ALLOWED_PHOTO_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif'];
        if (!ALLOWED_PHOTO_EXTS.includes(fileExt) || (!file.type.startsWith('image/') && file.type !== '')) {
          return NextResponse.json({
            success: false,
            message: `Unsupported photograph format (.${fileExt}). Only image files (JPG, JPEG, PNG, WEBP) are allowed for site inspection photographs. Documents and application files (.xlsx, .pdf, .apk) are not permitted.`
          }, { status: 400 });
        }
      }

      const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB (accommodates DWG/CAD deliverable files)
      if (file.size > MAX_FILE_SIZE_BYTES) {
        return NextResponse.json({
          success: false,
          message: 'File size exceeds the maximum permitted limit of 50 MB per file.'
        }, { status: 400 });
      }

      // Convert Next.js File to Buffer
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const isDwgOrCad = /\.(dwg|dxf|cad|rvt|ifc)$/i.test(file.name) || file.type.includes('acad') || file.type.includes('dwg');
      const isImage = file.type.startsWith('image/') || /\.(png|jpg|jpeg|webp|gif|svg)$/i.test(file.name);
      // For PDFs, Documents, and CAD drawings, use 'raw' in Cloudinary to avoid "Restricted Media Types" delivery block
      const resourceType = isImage ? 'image' : 'raw';

      let fileUrl = '';
      let publicId = '';
      const safeFolder = targetFolder.replace(/\.\./g, '').replace(/^\/+|\/+$/g, '') || 'project_drawings';

      const saveToLocalDisk = () => {
        const uploadsDir = path.join(getLocalUploadsRoot(), safeFolder);
        if (!fs.existsSync(uploadsDir)) {
          fs.mkdirSync(uploadsDir, { recursive: true });
        }
        const safeName = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
        const filePath = path.join(uploadsDir, safeName);
        fs.writeFileSync(filePath, buffer);
        fileUrl = `/uploads/${safeFolder}/${safeName}`;
        publicId = safeName;
      };

      if (shouldUseCloudinary()) {
        try {
          const cloudinaryInstance = getCloudinary();
          // Upload to Cloudinary using stream into designated folder
          const result = await new Promise<any>((resolve, reject) => {
            cloudinaryInstance.uploader.upload_stream(
              {
                resource_type: resourceType,
                folder: safeFolder,
                use_filename: true,
                unique_filename: true,
              },
              (error, result) => {
                if (error) {
                  console.error('[UploadRoute] Cloudinary upload error:', error);
                  reject(error);
                } else {
                  resolve(result);
                }
              }
            ).end(buffer);
          });

          fileUrl = result.secure_url || result.url;
          publicId = result.public_id;
          // Cache locally so View/Download via /api/proxy-pdf serves instantly without waiting on Cloudinary API
          writeCachedFile(fileUrl, buffer, file.type || getMimeTypeForFile(file.name, buffer));
        } catch (cloudErr) {
          console.warn('[UploadRoute] Cloudinary failed, saving to local hard disk:', cloudErr);
          saveToLocalDisk();
        }
      } else {
        saveToLocalDisk();
      }

      return NextResponse.json({
        success: true,
        url: fileUrl,
        secure_url: fileUrl,
        name: file.name,
        size: file.size,
        type: file.type,
        publicId: publicId,
        folder: targetFolder,
      });
    } catch (err: any) {
      console.error('[UploadRoute] Upload handler error:', err);
      return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
  });
}
