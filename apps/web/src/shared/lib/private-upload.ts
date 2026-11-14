import { PRIVATE_FILE_MAX_BYTES, type PrivateFileDto, type PrivateFilePurpose, type PrivateUploadDto } from "@pvh/shared";
import { api } from "./api-client";
import { mediaSrc } from "./media-url";
import { putUpload } from "./put-upload";

// Bước 37: tải một tệp lên kho riêng tư (bài nộp của việc, tệp thông báo): xin URL → PUT thẳng lên kho → máy chủ kiểm tra
// loại thật (magic bytes). Trả mô tả tệp để gắn vào bài nộp/thông báo bằng id.
export async function uploadPrivateFile(
  file: File,
  purpose: PrivateFilePurpose,
  onProgress?: (percent: number) => void,
): Promise<PrivateFileDto> {
  if (file.size > PRIVATE_FILE_MAX_BYTES) throw new Error(`Tệp "${file.name}" quá lớn (tối đa ${PRIVATE_FILE_MAX_BYTES / 1024 / 1024} MB)`);
  const presign = await api<PrivateUploadDto>("/private-files/presign", {
    method: "POST",
    body: JSON.stringify({ purpose, filename: file.name, mimeType: file.type || "application/octet-stream", size: file.size }),
  });
  await putUpload(file, presign, onProgress);
  return api<PrivateFileDto>(`/private-files/${presign.id}/complete`, { method: "POST" });
}

// Tải tệp về bằng URL ký sẵn (máy chủ luôn trả Content-Disposition: attachment nên trang hiện tại không bị rời đi).
export function downloadSigned(url: string): void {
  window.location.assign(mediaSrc(url));
}

export const formatBytes = (n: number): string =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
