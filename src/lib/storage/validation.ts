export const MAX_ATTACHMENT_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB (Gmail limit)

export const BLOCKED_EXTENSIONS = new Set([
  "exe",
  "bat",
  "cmd",
  "sh",
  "msi",
  "scr",
  "com",
  "vbs",
  "ps1",
  "reg",
  "jar",
  "pif",
]);

export interface AttachmentValidationResult {
  valid: boolean;
  error?: string;
}

export function validateAttachment(file: {
  name: string;
  size: number;
}): AttachmentValidationResult {
  if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
    return {
      valid: false,
      error: `File size exceeds maximum allowed limit of 25 MB (${(file.size / (1024 * 1024)).toFixed(1)} MB uploaded).`,
    };
  }

  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  if (BLOCKED_EXTENSIONS.has(extension)) {
    return {
      valid: false,
      error: `File extension '.${extension}' is blocked for security reasons.`,
    };
  }

  return { valid: true };
}

