const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const DATA_FILE = path.join(__dirname, 'data.json');
let laporan = [];
try { laporan = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { laporan = []; }
let blob = null;
try { if (process.env.BLOB_READ_WRITE_TOKEN) blob = require('@vercel/blob'); } catch (e) { blob = null; }
const BLOB_PATH = 'data/' + (process.env.DATA_KEY || 'rekap-kapur') + '/reports.json';
let siap = (async function () {
  if (!blob) return;
  try {
    const hasil = await blob.list({ prefix: BLOB_PATH });
    const berkas = (hasil.blobs || []).find(function (b) { return b.pathname === BLOB_PATH; });
    if (berkas) { const r = await fetch(berkas.url + '?t=' + Date.now()); if (r.ok) laporan = await r.json(); }
  } catch (e) {}
})();
async function simpan() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(laporan)); } catch (e) {}
  if (blob) await blob.put(BLOB_PATH, JSON.stringify(laporan), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 0 });
}
function kirim(res, kode, isi, tipe) { res.writeHead(kode, { 'Content-Type': tipe || 'application/json; charset=utf-8' }); res.end(isi); }
function json(res, kode, obj) { kirim(res, kode, JSON.stringify(obj)); }
function pinBenar(req, url) { return (req.headers['x-admin-pin'] || url.searchParams.get('pin') || '') === ADMIN_PIN; }
function bersih(v, maks) { return String(v == null ? '' : v).trim().slice(0, maks || 200); }
function satuLampiran(x) {
  if (!x || typeof x.dataUrl !== 'string' || x.dataUrl.indexOf('data:') !== 0 || x.dataUrl.length > 12000000) return null;
  return { nama: bersih(x.nama, 200) || 'lampiran', dataUrl: x.dataUrl };
}
function daftarLampiran(v) {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).map(satuLampiran).filter(Boolean).slice(0, 5);
}
function namaLampiran(v) { return daftarLampiran(v).map(function (x) { return x.nama; }).join('; '); }
function asalSitus(req) { const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim(); const host = req.headers['x-forwarded-host'] || req.headers.host; return host ? proto + '://' + host : ''; }
function linkLampiran(req, x, jenis) { return daftarLampiran(x[jenis]).map(function (lampiran, i) { return asalSitus(req) + '/api/lampiran/' + encodeURIComponent(x.id) + '/' + jenis + '/' + i + '?pin=' + encodeURIComponent(ADMIN_PIN) + '&download=1'; }).join(' | '); }
function unikDari(kunci) {
  const hasil = [];
  laporan.forEach(function (x) { const v = bersih(x[kunci], 100); if (v && hasil.indexOf(v) < 0) hasil.push(v); });
  return hasil.sort(function (a, b) { return a.localeCompare(b); });
}
function csvSel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
const server = http.createServer(async function (req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    fs.readFile(path.join(__dirname, 'public', 'index.html'), function (err, data) {
      if (err) return kirim(res, 500, 'index.html tidak ditemukan', 'text/plain; charset=utf-8');
      kirim(res, 200, data, 'text/html; charset=utf-8');
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true, blob: !!blob });
  await siap;
  if (req.method === 'GET' && url.pathname === '/api/pilihan') {
    return json(res, 200, { nama: unikDari('nama'), plat: unikDari('plat') });
  }
  if (req.method === 'POST' && url.pathname === '/api/laporan') {
    let body = '';
    req.on('data', function (c) { body += c; if (body.length > 30000000) req.destroy(); });
    req.on('end', async function () {
      let d; try { d = JSON.parse(body); } catch (e) { return json(res, 400, { error: 'Data tidak valid' }); }
      if ((Array.isArray(d.suratJalan) && d.suratJalan.length > 10) || (Array.isArray(d.nota) && d.nota.length > 10)) {
        return json(res, 400, { error: 'Lampiran surat jalan dan nota masing-masing maksimal 10 foto/file' });
      }
      const item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        tanggal: bersih(d.tanggal, 20), nama: bersih(d.nama, 100), plat: bersih(d.plat, 30).toUpperCase(),
        shift: bersih(d.shift, 50), tonase: Number(d.tonase) || 0, tujuan: bersih(d.tujuan, 150),
        perbaikan: bersih(d.perbaikan, 1000), suratJalan: daftarLampiran(d.suratJalan), nota: daftarLampiran(d.nota),
        dibuat: new Date().toISOString()
      };
      if (!item.tanggal || !item.nama || !item.plat || !item.shift || !(item.tonase > 0) || !item.tujuan) return json(res, 400, { error: 'Tanggal, nama, plat, shift, tonase, dan tujuan wajib diisi' });
      laporan.unshift(item);
      try { await simpan(); } catch (e) { return json(res, 500, { error: 'Gagal menyimpan data' }); }
      json(res, 201, { ok: true, id: item.id });
    });
    return;
  }
  if (url.pathname.indexOf('/api/') === 0 && !pinBenar(req, url)) return json(res, 401, { error: 'PIN admin salah' });
  if (req.method === 'GET' && url.pathname === '/api/rekap') {
    const data = laporan.map(function (x) {
      const y = Object.assign({}, x);
      y.suratJalan = daftarLampiran(x.suratJalan).map(function (l) { return { nama: l.nama }; });
      y.nota = daftarLampiran(x.nota).map(function (l) { return { nama: l.nama }; });
      return y;
    });
    return json(res, 200, { data: data, totalTonase: laporan.reduce(function (s, x) { return s + (Number(x.tonase) || 0); }, 0) });
  }
  if (req.method === 'GET' && (url.pathname === '/api/rekap.csv' || url.pathname === '/api/rekap.xlsx')) {
    const baris = [['Tanggal', 'Nama Supir', 'Plat', 'Shift', 'Tonase (KG)', 'Tujuan', 'Perbaikan', 'Surat Jalan', 'Link Download Surat Jalan', 'Nota', 'Link Download Nota']];
    laporan.forEach(function (x) { baris.push([x.tanggal, x.nama, x.plat, x.shift, x.tonase, x.tujuan, x.perbaikan, namaLampiran(x.suratJalan), linkLampiran(req, x, 'suratJalan'), namaLampiran(x.nota), linkLampiran(req, x, 'nota')]); });
    if (url.pathname.endsWith('.xlsx')) { const ExcelJS = require('exceljs'); const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Rekap Kapur'); baris.forEach(function (r) { ws.addRow(r); }); ws.getRow(1).font = { bold: true }; ws.columns.forEach(function (c) { c.width = 18; }); const buf = await wb.xlsx.writeBuffer(); res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="rekap-kapur.xlsx"' }); return res.end(Buffer.from(buf)); } res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rekap-kapur.csv"' });
    return res.end(baris.map(function (r) { return r.map(csvSel).join(','); }).join('\n'));
  }
  const cocokLampiran = url.pathname.match(/^\/api\/lampiran\/([^/]+)\/(suratJalan|nota)(?:\/(\d+))?$/);
  if (req.method === 'GET' && cocokLampiran) {
    const item = laporan.find(function (x) { return x.id === cocokLampiran[1]; });
    const lamp = item ? daftarLampiran(item[cocokLampiran[2]])[Number(cocokLampiran[3] || 0)] : null;
    if (!lamp) return json(res, 404, { error: 'Lampiran tidak ditemukan' });
    const m = lamp.dataUrl.match(/^data:([^;]+);base64,(.*)$/);
    if (!m) return json(res, 404, { error: 'Lampiran tidak valid' });
    res.writeHead(200, { 'Content-Type': m[1], 'Content-Disposition': (url.searchParams.get('download') ? 'attachment' : 'inline') + '; filename="' + lamp.nama.replace(/"/g, '') + '"' });
    return res.end(Buffer.from(m[2], 'base64'));
  }
  if (req.method === 'DELETE' && url.pathname.indexOf('/api/laporan/') === 0) {
    const id = url.pathname.split('/').pop();
    laporan = laporan.filter(function (x) { return x.id !== id; });
    try { await simpan(); } catch (e) { return json(res, 500, { error: 'Gagal menyimpan data' }); }
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Tidak ditemukan' });
});
if (require.main === module) server.listen(PORT, function () { console.log('Rekap kapur jalan di port ' + PORT); });
module.exports = server;
