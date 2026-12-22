// Which files count as images for an answer. Used by both the window and the main process (hence .mjs, which both
// can import), so they always accept the same files.

// Electron gives files in many image formats an empty type; those are recognized by their extension.
const imageExtensions = [
  // Common and web formats
  ".png", ".apng", ".jpg", ".jpeg", ".jpe", ".jfif", ".gif", ".webp", ".avif", ".bmp", ".dib", ".svg", ".svgz", ".ico", ".cur",
  ".heic", ".heif", ".tif", ".tiff", ".jxl", ".jp2", ".j2k", ".jpf", ".jpx", ".jxr", ".wdp", ".hdp",
  // Editors, icons and system formats
  ".psd", ".psb", ".xcf", ".kra", ".ora", ".icns", ".emf", ".wmf", ".pct", ".pict",
  // High dynamic range, textures and film
  ".exr", ".hdr", ".dds", ".ktx", ".ktx2", ".tga", ".dpx", ".cin",
  // Simple and older bitmaps
  ".ppm", ".pbm", ".pgm", ".pnm", ".pam", ".pfm", ".pcx", ".qoi", ".sgi", ".rgb", ".ras", ".xbm", ".xpm", ".xwd", ".wbmp",
  // Camera raw
  ".dng", ".cr2", ".cr3", ".crw", ".nef", ".nrw", ".arw", ".srf", ".sr2", ".orf", ".rw2", ".raf", ".pef", ".srw", ".x3f",
];

// The files a file input lets the user choose, as its accept attribute.
export const acceptedImageFiles = ["image/*", ...imageExtensions].join(",");

export function isImageFile({ type, name }) {
  if (type) return type.startsWith("image/");
  const lowerCaseName = name.toLowerCase();
  return imageExtensions.some((extension) => lowerCaseName.endsWith(extension));
}
