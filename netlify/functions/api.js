// Rekap Kapur API — data PERSISTEN di Netlify Blobs (tidak hilang restart/redeploy).
// Laporan disimpan sebagai metadata JSON, foto disimpan sebagai blob terpisah.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const KEY_DATA = 'laporan.json';

// --- Storage: Netlify Blobs di produksi, file lokal untuk tes di komputer ---
let store = null;
function getBlobs(event) {
  try {
    const blobs = require('@netlify/blobs');
    if (event && blobs.connectLambda) blobs.connectLambda(event);
    return blobs.getStore({ name: 'rekap-kapur', consistency: 'strong' });
  } catch (e) { return null; }
}
const LOCAL_DIR = path.join(__dirname, '..', '..', '.data-lokal');
async function bacaData(event) {
  store = store || getBlobs(event);
  if (store) {
    const v = await store.get(KEY_DATA, { type: 'json' });
    return Array.isArray(v) ? v : [];
  }
  try { return JSON.parse(fs.readFileSync(path.join(LOCAL_DIR, KEY_DATA), 'utf8')); } catch (e) { return []; }
}
async function simpanData(event, laporan) {
  store = store || getBlobs(event);
  if (store) { await store.setJSON(KEY_DATA, laporan); return; }
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_DIR, KEY_DATA), JSON.stringify(laporan));
}
async function simpanFoto(event, kunci, buffer, tipe) {
  store = store || getBlobs(event);
  if (store) { await store.set(kunci, buffer, { metadata: { tipe } }); return; }
  const f = path.join(LOCAL_DIR, kunci);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, buffer);
  fs.writeFileSync(f + '.tipe', tipe);
}
async function bacaFoto(event, kunci) {
  store = store || getBlobs(event);
  if (store) {
    const r = await store.getWithMetadata(kunci, { type: 'arrayBuffer' });
    if (!r) return null;
    return { buffer: Buffer.from(r.data), tipe: (r.metadata && r.metadata.tipe) || 'image/jpeg' };
  }
  const f = path.join(LOCAL_DIR, kunci);
  if (!fs.existsSync(f)) return null;
  let tipe = 'image/jpeg';
  try { tipe = fs.readFileSync(f + '.tipe', 'utf8'); } catch (e) {}
  return { buffer: fs.readFileSync(f), tipe };
}
async function hapusFoto(event, kunci) {
  store = store || getBlobs(event);
  if (store) { try { await store.delete(kunci); } catch (e) {} return; }
  try { fs.unlinkSync(path.join(LOCAL_DIR, kunci)); } catch (e) {}
}

// --- Helper ---
function bersih(v, maks) { return String(v == null ? '' : v).trim().slice(0, maks || 200); }
function json(kode, obj) {
  return { statusCode: kode, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(obj) };
}
function tokenFoto(id, jenis, i) {
  return crypto.createHmac('sha256', ADMIN_PIN).update(id + '/' + jenis + '/' + i).digest('hex').slice(0, 32);
}
function pinBenar(event, url) {
  const h = {};
  Object.keys(event.headers || {}).forEach(k => { h[k.toLowerCase()] = event.headers[k]; });
  return (h['x-admin-pin'] || url.searchParams.get('pin') || '') === ADMIN_PIN;
}
function asalSitus(event) {
  const h = {};
  Object.keys(event.headers || {}).forEach(k => { h[k.toLowerCase()] = event.headers[k]; });
  const proto = String(h['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = h['x-forwarded-host'] || h.host;
  return host ? proto + '://' + host : 'https://rekap-kapur.netlify.app';
}
function urlFoto(event, id, jenis, i) {
  return asalSitus(event) + '/api/lampiran/' + encodeURIComponent(id) + '/' + jenis + '/' + i + '?t=' + tokenFoto(id, jenis, i);
}
function csvSel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
function jamWIB(v) {
  const d = new Date(v); if (isNaN(d)) return '';
  return d.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '.') + ' WIB';
}

exports.handler = async function (event) {
  try {
    const raw = event.rawUrl ? new URL(event.rawUrl) : new URL(event.path, 'http://x');
    let pathname = raw.pathname.replace('/.netlify/functions/api', '/api');
    const url = new URL(pathname + raw.search, 'http://x');
    const method = event.httpMethod;

    if (method === 'GET' && pathname === '/api/pilihan') {
      const laporan = await bacaData(event);
      const unik = k => [...new Set(laporan.map(x => bersih(x[k], 100)).filter(Boolean))].sort();
      return json(200, { nama: unik('nama'), plat: unik('plat') });
    }

    if (method === 'POST' && pathname === '/api/laporan') {
      const bodyText = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8').toString('utf8') : '{}';
      const d = JSON.parse(bodyText);
      if ((Array.isArray(d.suratJalan) && d.suratJalan.length > 5) || (Array.isArray(d.nota) && d.nota.length > 5)) {
        return json(400, { error: 'Lampiran surat jalan dan nota masing-masing maksimal 5 foto/file' });
      }
      const item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        tanggal: bersih(d.tanggal, 20), nama: bersih(d.nama, 100), plat: bersih(d.plat, 30).toUpperCase(),
        shift: bersih(d.shift, 50), tonase: Number(d.tonase) || 0, tujuan: bersih(d.tujuan, 150),
        perbaikan: bersih(d.perbaikan, 1000), suratJalan: [], nota: [],
        dibuat: new Date().toISOString()
      };
      if (!item.tanggal || !item.nama || !item.plat || !item.shift || !(item.tonase > 0) || !item.tujuan) {
        return json(400, { error: 'Tanggal, nama, plat, shift, tonase, dan tujuan wajib diisi' });
      }
      for (const jenis of ['suratJalan', 'nota']) {
        const daftar = Array.isArray(d[jenis]) ? d[jenis] : (d[jenis] ? [d[jenis]] : []);
        for (let i = 0; i < daftar.length; i++) {
          const x = daftar[i];
          if (!x || typeof x.dataUrl !== 'string') continue;
          const m = x.dataUrl.match(/^data:([^;]+);base64,(.*)$/);
          if (!m) continue;
          const buffer = Buffer.from(m[2], 'base64');
          if (buffer.length > 8000000) return json(400, { error: 'Lampiran maksimal 8 MB per file' });
          const kunci = 'foto/' + item.id + '/' + jenis + '/' + i;
          await simpanFoto(event, kunci, buffer, m[1]);
          item[jenis].push({ nama: bersih(x.nama, 200) || 'lampiran.jpg', tipe: m[1], kunci });
        }
      }
      const laporan = await bacaData(event);
      laporan.unshift(item);
      await simpanData(event, laporan);
      return json(201, { ok: true, id: item.id });
    }

    // Foto full: boleh pakai PIN admin ATAU token khusus foto itu (untuk klik dari Excel, PIN tidak bocor)
    const cocok = pathname.match(/^\/api\/lampiran\/([^/]+)\/(suratJalan|nota)(?:\/(\d+))?$/);
    if (method === 'GET' && cocok) {
      const id = decodeURIComponent(cocok[1]), jenis = cocok[2], i = Number(cocok[3] || 0);
      if (!pinBenar(event, url) && url.searchParams.get('t') !== tokenFoto(id, jenis, i)) {
        return json(401, { error: 'PIN admin salah' });
      }
      const laporan = await bacaData(event);
      const item = laporan.find(x => x.id === id);
      const lamp = item && item[jenis] && item[jenis][i];
      if (!lamp) return json(404, { error: 'Lampiran tidak ditemukan' });
      const foto = await bacaFoto(event, lamp.kunci);
      if (!foto) return json(404, { error: 'Foto tidak ditemukan di penyimpanan' });
      return {
        statusCode: 200,
        headers: {
          'Content-Type': foto.tipe,
          'Content-Disposition': (url.searchParams.get('download') ? 'attachment' : 'inline') + '; filename="' + String(lamp.nama).replace(/"/g, '') + '"',
          'Cache-Control': 'private, max-age=3600'
        },
        body: foto.buffer.toString('base64'), isBase64Encoded: true
      };
    }

    if (pathname.indexOf('/api/') === 0 && !pinBenar(event, url)) return json(401, { error: 'PIN admin salah' });

    if (method === 'GET' && pathname === '/api/rekap') {
      const laporan = await bacaData(event);
      const data = laporan.map(x => {
        const y = Object.assign({}, x);
        for (const jenis of ['suratJalan', 'nota']) {
          y[jenis] = (x[jenis] || []).map((l, i) => ({ nama: l.nama, url: urlFoto(event, x.id, jenis, i) }));
        }
        return y;
      });
      return json(200, { data, totalTonase: laporan.reduce((s, x) => s + (Number(x.tonase) || 0), 0) });
    }

    if (method === 'GET' && pathname === '/api/rekap.csv') {
      // CSV murni tidak bisa menyimpan gambar. Foto ada di Export Excel.
      const laporan = await bacaData(event);
      const baris = [['Tanggal', 'Jam Submit', 'Nama Supir', 'Plat', 'Shift', 'Tonase (KG)', 'Tujuan', 'Perbaikan', 'Surat Jalan (nama file)', 'Nota (nama file)']];
      laporan.forEach(x => baris.push([x.tanggal, jamWIB(x.dibuat), x.nama, x.plat, x.shift, x.tonase, x.tujuan, x.perbaikan,
        (x.suratJalan || []).map(l => l.nama).join('; '), (x.nota || []).map(l => l.nama).join('; ')]));
      return {
        statusCode: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rekap-kapur.csv"' },
        body: '\ufeff' + baris.map(r => r.map(csvSel).join(',')).join('\n')
      };
    }

    if (method === 'GET' && pathname === '/api/rekap.xlsx') {
      const laporan = await bacaData(event);
      const ExcelJS = require('exceljs');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Rekap Kapur');
      const maksS = Math.max(1, ...laporan.map(x => (x.suratJalan || []).length));
      const maksN = Math.max(1, ...laporan.map(x => (x.nota || []).length));
      const kepala = ['Tanggal', 'Jam Submit', 'Supir', 'Plat', 'Shift', 'Tonase (KG)', 'Tujuan', 'Perbaikan'];
      for (let i = 0; i < maksS; i++) kepala.push('Surat Jalan ' + (i + 1) + ' (klik foto = full)');
      for (let i = 0; i < maksN; i++) kepala.push('Nota ' + (i + 1) + ' (klik foto = full)');
      ws.addRow(kepala);
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).height = 32;
      const lebar = [12, 11, 14, 13, 10, 13, 13, 24];
      kepala.forEach((_, i) => { ws.getColumn(i + 1).width = lebar[i] || 16; });
      for (let r = 0; r < laporan.length; r++) {
        const x = laporan[r];
        const row = ws.addRow([x.tanggal, jamWIB(x.dibuat), x.nama, x.plat, x.shift, x.tonase, x.tujuan, x.perbaikan]);
        row.height = 78;
        row.alignment = { vertical: 'middle', wrapText: true };
        const jenisList = [['suratJalan', 8], ['nota', 8 + maksS]];
        for (const [jenis, kolomAwal] of jenisList) {
          const daftar = x[jenis] || [];
          for (let i = 0; i < daftar.length; i++) {
            const kolom = kolomAwal + i; // 0-based untuk gambar
            const link = urlFoto(event, x.id, jenis, i);
            const sel = row.getCell(kolom + 1);
            sel.value = { text: 'Klik foto full', hyperlink: link };
            sel.font = { color: { argb: 'FF0563C1' }, underline: true, size: 9 };
            sel.alignment = { vertical: 'bottom', horizontal: 'center' };
            const foto = await bacaFoto(event, daftar[i].kunci);
            if (foto && /^image\/(jpeg|png|gif)/.test(foto.tipe)) {
              const ext = foto.tipe === 'image/png' ? 'png' : (foto.tipe === 'image/gif' ? 'gif' : 'jpeg');
              const imgId = wb.addImage({ buffer: foto.buffer, extension: ext });
              ws.addImage(imgId, {
                tl: { col: kolom + 0.08, row: r + 1.06 },
                ext: { width: 92, height: 82 },
                hyperlinks: { hyperlink: link, tooltip: 'Klik untuk foto full' }
              });
            }
          }
        }
      }
      ws.freezePanes = 'A2';
      const buf = await wb.xlsx.writeBuffer();
      return {
        statusCode: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="rekap-kapur.xlsx"'
        },
        body: Buffer.from(buf).toString('base64'), isBase64Encoded: true
      };
    }

    if (method === 'DELETE' && pathname.indexOf('/api/laporan/') === 0) {
      const id = decodeURIComponent(pathname.split('/').pop());
      const laporan = await bacaData(event);
      const item = laporan.find(x => x.id === id);
      if (item) {
        for (const jenis of ['suratJalan', 'nota']) {
          for (const l of (item[jenis] || [])) await hapusFoto(event, l.kunci);
        }
      }
      await simpanData(event, laporan.filter(x => x.id !== id));
      return json(200, { ok: true });
    }

    return json(404, { error: 'Tidak ditemukan' });
  } catch (e) {
    return json(500, { error: 'Gagal: ' + e.message });
  }
};
