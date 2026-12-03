import { strToU8, zipSync } from 'fflate';
import { loadProfilePhoto } from './profile-photo';

export interface RankingParticipant {
  rank: number; score: number; name: string; school: string | null; target: string | null; image: string | null;
}

export function safeFilename(value: string): string {
  return value.normalize('NFKC').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'tryout';
}

export function formatTarget(value: string | null): string {
  if (!value) return '';
  try {
    const target: unknown = JSON.parse(value);
    if (!target || typeof target !== 'object' || Array.isArray(target)) return value;
    return ['pilihan1', 'pilihan2', 'pilihan3'].map((key, index) => {
      const choice: unknown = (target as Record<string, unknown>)[key];
      if (!choice) return '';
      if (typeof choice === 'string') return `${index + 1}. ${choice}`;
      if (typeof choice !== 'object') return '';
      const fields = choice as Record<string, unknown>;
      const university = fields.university ?? fields.uni ?? fields.acronym;
      const major = fields.jurusan ?? fields.prodi;
      const text = [university, major].filter((part): part is string => typeof part === 'string' && Boolean(part)).join(' - ');
      return text ? `${index + 1}. ${text}` : '';
    }).filter(Boolean).join('; ') || value;
  } catch { return value; }
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Keep user-controlled names/schools/targets from executing as spreadsheet formulas.
  if (typeof value === 'string' && (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export async function buildRankingArchive(title: string, highlightCount: number, participants: RankingParticipant[]) {
  const files: Record<string, Uint8Array> = {};
  const rows: Array<{ rank: number; name: string; score: number; school: string; target: string; photo: string; photoStatus: string }> = [];
  const deadline = AbortSignal.timeout(25000);
  let totalPhotoBytes = 0;
  // Small batches bound parallel requests, memory and total export duration.
  for (let offset = 0; offset < participants.length; offset += 5) {
    const batch = participants.slice(offset, offset + 5);
    const photos = await Promise.all(batch.map(participant => totalPhotoBytes >= 30 * 1024 * 1024 || deadline.aborted
      ? Promise.resolve({ status: 'Batas ukuran atau waktu arsip tercapai', bytes: undefined, extension: undefined })
      : loadProfilePhoto(participant.image, deadline)));
    batch.forEach((participant, index) => {
      const photo = photos[index];
      const basename = `${String(participant.rank).padStart(2, '0')}-${safeFilename(participant.name)}`;
      let path = '';
      let status = photo.status;
      if (photo.bytes && totalPhotoBytes + photo.bytes.length <= 30 * 1024 * 1024) {
        path = `foto/${basename}.${photo.extension}`;
        files[path] = photo.bytes;
        totalPhotoBytes += photo.bytes.length;
      } else if (photo.bytes) status = 'Batas ukuran arsip tercapai';
      const row = { rank: participant.rank, name: participant.name, score: Math.round(participant.score),
        school: participant.school ?? '', target: formatTarget(participant.target), photo: path, photoStatus: status };
      rows.push(row);
      files[`peserta/${basename}.txt`] = strToU8([
        `Tryout: ${title}`, `Peringkat: ${row.rank}`, `Nama: ${row.name}`, `Skor IRT: ${row.score}`,
        `Sekolah: ${row.school || 'Belum diisi'}`, `Target PTN/jurusan: ${row.target || 'Belum diisi'}`,
        `Foto: ${row.photo || row.photoStatus}`,
      ].join('\r\n'));
    });
  }
  const exportedAt = new Date().toISOString();
  files['ranking.csv'] = strToU8('\uFEFF' + [
    ['Peringkat', 'Nama', 'Skor IRT', 'Sekolah', 'Target PTN/Jurusan', 'File Foto', 'Status Foto'].map(csvCell).join(','),
    ...rows.map(row => Object.values(row).map(csvCell).join(',')),
  ].join('\r\n'));
  files['ranking.json'] = strToU8(JSON.stringify({ tryout: title, highlightCount, exportedAt, participants: rows }, null, 2));
  files['README.txt'] = strToU8([
    `Data top ${highlightCount} - ${title}`, `Jumlah peserta dalam arsip: ${rows.length}`, `Diekspor: ${exportedAt}`,
    'Sumber: ranking resmi leaderboard; jumlah mengikuti pengaturan Leaderboard yang sudah disimpan.',
    'Skor dibulatkan sama seperti leaderboard. Profil memakai data terbaru saat diunduh.',
    'ranking.csv: tabel untuk spreadsheet. ranking.json: data terstruktur. peserta/: teks siap disalin. foto/: foto profil.',
    'Data yang belum diisi dibiarkan kosong. Foto yang hilang/gagal diambil dicatat di Status Foto, tanpa mengganti foto peserta.',
    'Batas foto: 3 MB/file, total 30 MB, waktu pengambilan 25 detik. Unduh ulang jika foto gagal karena waktu habis.',
  ].join('\r\n'));
  return zipSync(files, { level: 0 });
}
