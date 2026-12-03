export async function prepareLosslessUploadFile(file, options = {}) {
  if (!file?.type?.startsWith('image/')) return file;
  try {
    const response = await (options.fetch || globalThis.fetch)('/api/image-upload/prepare' + (options.pngOnly ? '?format=png' : ''), {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type }, body: file,
      signal: AbortSignal.timeout(options.timeoutMs || 90000)
    });
    if (!response.ok) return file;
    const blob = await response.blob();
    if (!blob.size || blob.size >= file.size || !['image/png', 'image/webp', file.type].includes(blob.type)) return file;
    const extension = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : file.name.split('.').pop();
    return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.' + extension, { type: blob.type, lastModified: file.lastModified });
  } catch { return file; }
}
