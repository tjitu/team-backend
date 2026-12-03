const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const extensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg',
};

// Profile URLs are student input. Only fetch public assets from the image providers we use.
export function isAllowedPhotoUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
    return url.hostname === 'res.cloudinary.com' || url.hostname === 'api.dicebear.com'
      || url.hostname.endsWith('.googleusercontent.com')
      || (url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/storage/v1/object/public/'));
  } catch { return false; }
}

export interface ProfilePhoto { bytes?: Uint8Array; extension?: string; status: string }

export async function loadProfilePhoto(value: string | null, signal: AbortSignal): Promise<ProfilePhoto> {
  if (!value?.trim()) return { status: 'Foto profil belum diisi' };
  try {
    const inline = value.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/);
    if (inline) {
      if (inline[2].length > MAX_PHOTO_BYTES * 1.4) return { status: 'Foto melebihi batas 3 MB' };
      const bytes = Buffer.from(inline[2], 'base64');
      if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return { status: 'Foto kosong atau melebihi batas 3 MB' };
      return { bytes, extension: extensions[inline[1]], status: 'Tersedia' };
    }
    let url = value.trim();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    for (let redirects = 0; redirects <= 3; redirects++) {
      if (!isAllowedPhotoUrl(url)) return { status: 'URL foto di luar penyedia yang didukung' };
      const response = await fetch(url, { signal: deadline, redirect: 'manual' });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) break;
        url = new URL(location, url).href;
        continue;
      }
      const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
      const extension = extensions[mime];
      if (!response.ok || !extension || !response.body) {
        await response.body?.cancel();
        return { status: 'Foto tidak tersedia atau format tidak didukung' };
      }
      if (Number(response.headers.get('content-length')) > MAX_PHOTO_BYTES) {
        await response.body.cancel();
        return { status: 'Foto melebihi batas 3 MB' };
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          size += chunk.length;
          if (size > MAX_PHOTO_BYTES) return { status: 'Foto melebihi batas 3 MB' };
          chunks.push(chunk);
        }
      } finally { await reader.cancel(); }
      if (!size) return { status: 'Foto kosong' };
      return { bytes: Buffer.concat(chunks), extension, status: 'Tersedia' };
    }
    return { status: 'Terlalu banyak pengalihan URL foto' };
  } catch { return { status: 'Foto gagal diunduh atau waktu pengambilan habis' }; }
}
