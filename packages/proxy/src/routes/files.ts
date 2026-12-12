/**
 * /api/files route — local file preview (images)
 */

import type { Hono } from "hono";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join, posix, win32 } from "node:path";
import { Readable } from "node:stream";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

function sanitizeUploadFilename(rawName: string): string {
  const base = basename(rawName.replace(/\\/g, "/")).replace(
    /[<>:"/\\|?*\x00-\x1f]/g,
    "_",
  );
  const trimmed = base.trim();
  return trimmed && trimmed !== "." && trimmed !== ".."
    ? trimmed
    : `upload_${Date.now()}`;
}

const IMAGE_EXTS: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};

function fileUriToPath(
  fileUri: string,
  useWindowsPaths: boolean,
): string | null {
  try {
    const url = new URL(fileUri);
    if (url.protocol !== "file:") return null;

    const pathname = decodeURIComponent(url.pathname);

    if (!useWindowsPaths) {
      if (url.hostname && url.hostname !== "localhost") {
        return `//${url.hostname}${pathname}`;
      }
      return pathname;
    }

    // Node's fileURLToPath() follows the host runtime OS. This custom branch
    // keeps Windows file:// URIs testable and correctly resolved even when the
    // code runs on a non-Windows host.
    if (url.hostname && url.hostname !== "localhost") {
      return `\\\\${url.hostname}${pathname.replaceAll("/", "\\")}`;
    }

    if (/^\/[A-Za-z]:/.test(pathname)) {
      return pathname.slice(1).replaceAll("/", "\\");
    }

    return pathname.replaceAll("/", "\\");
  } catch {
    return null;
  }
}

function normalizeLegacyPath(
  filePath: string,
  useWindowsPaths: boolean,
): string {
  // Backward-compatibility for old clients that already rewrote file:///C:/...
  // into /C:/... before the URI-safe pipeline existed.
  if (useWindowsPaths && /^\/[A-Za-z]:/.test(filePath)) {
    return filePath.slice(1);
  }
  return filePath;
}

function looksLikeWindowsPath(filePath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(filePath) || /^\\\\/.test(filePath);
}

function inferWindowsPathMode(
  home: string,
  fileRef: string,
  useWindowsPaths?: boolean,
): boolean {
  if (typeof useWindowsPaths === "boolean") {
    return useWindowsPaths;
  }

  if (looksLikeWindowsPath(home)) {
    return true;
  }

  if (home.startsWith("/") && !/^\/[A-Za-z]:/.test(home)) {
    return false;
  }

  if (fileRef.startsWith("file://")) {
    try {
      const url = new URL(fileRef);
      const pathname = decodeURIComponent(url.pathname);
      return (
        (Boolean(url.hostname) && url.hostname !== "localhost") ||
        /^\/[A-Za-z]:/.test(pathname)
      );
    } catch {
      return false;
    }
  }

  return looksLikeWindowsPath(fileRef) || /^\/[A-Za-z]:/.test(fileRef);
}

export function resolveSafeHomeFilePath(
  fileRef: string,
  home = homedir(),
  useWindowsPaths?: boolean,
): string | null {
  const windowsPaths = inferWindowsPathMode(home, fileRef, useWindowsPaths);
  const pathApi = windowsPaths ? win32 : posix;
  const resolvedHome = pathApi.resolve(home);
  const localPath = fileRef.startsWith("file://")
    ? fileUriToPath(fileRef, windowsPaths)
    : normalizeLegacyPath(fileRef, windowsPaths);
  if (!localPath) return null;

  const resolvedPath = pathApi.isAbsolute(localPath)
    ? pathApi.resolve(localPath)
    : pathApi.resolve(resolvedHome, localPath);
  const relativePath = pathApi.relative(resolvedHome, resolvedPath);

  if (
    relativePath.startsWith("..") ||
    pathApi.isAbsolute(relativePath)
  ) {
    return null;
  }

  return resolvedPath;
}

export function registerFileRoutes(app: Hono): void {
  app.get("/api/files", async (c) => {
    const fileRef = c.req.query("uri") ?? c.req.query("path");
    if (!fileRef) {
      return c.json({ error: "Missing 'uri' or 'path' query param" }, 400);
    }

    // Security: only serve files under home dir
    const resolved = resolveSafeHomeFilePath(fileRef);
    if (!resolved) {
      return c.json({ error: "Access denied" }, 403);
    }

    // Only serve images
    const ext = extname(resolved).toLowerCase();
    const mimeType = IMAGE_EXTS[ext];
    if (!mimeType) {
      return c.json({ error: `Unsupported file type: ${ext}` }, 400);
    }

    if (!existsSync(resolved)) {
      return c.json({ error: "File not found" }, 404);
    }

    const stream = createReadStream(resolved);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": mimeType,
        "Cache-Control": "public, max-age=3600",
      },
    });
  });

  app.post("/api/files/upload", async (c) => {
    try {
      const body = await c.req.parseBody();
      const uploaded = body["file"];
      if (!(uploaded instanceof File)) {
        return c.json({ error: "Missing 'file' field in multipart form" }, 400);
      }
      if (uploaded.size > MAX_UPLOAD_BYTES) {
        return c.json(
          { error: `文件过大（最大支持 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB）` },
          413,
        );
      }

      const rawWorkspaceUri =
        typeof body["workspaceUri"] === "string"
          ? body["workspaceUri"].trim()
          : "";
      let uploadDir = join(
        homedir(),
        ".gemini",
        "antigravity",
        "scratch",
        "porta-uploads",
      );
      if (rawWorkspaceUri.startsWith("file://")) {
        try {
          const wsPath = fileURLToPath(rawWorkspaceUri);
          if (wsPath) {
            uploadDir = join(wsPath, ".porta-uploads");
          }
        } catch {
          // Fallback to default scratch/porta-uploads
        }
      }

      await mkdir(uploadDir, { recursive: true });
      const safeName = sanitizeUploadFilename(uploaded.name || "file");
      let destPath = join(uploadDir, safeName);
      if (existsSync(destPath)) {
        const ext = extname(safeName);
        const stem = ext ? safeName.slice(0, -ext.length) : safeName;
        destPath = join(uploadDir, `${stem}_${Date.now()}${ext}`);
      }

      const buffer = Buffer.from(await uploaded.arrayBuffer());
      await writeFile(destPath, buffer);

      return c.json({
        ok: true,
        path: destPath,
        name: basename(destPath),
        size: uploaded.size,
        mimeType: uploaded.type || "application/octet-stream",
      });
    } catch (err) {
      return c.json(
        { error: `上传失败：${(err as Error).message}` },
        500,
      );
    }
  });
}
