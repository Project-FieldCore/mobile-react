export const FileSystemUploadType = {
  BINARY_CONTENT: 0,
  MULTIPART: 1,
} as const;

export async function uploadAsync() {
  return { status: 200, body: '{}', headers: {}, mimeType: 'application/json' };
}
