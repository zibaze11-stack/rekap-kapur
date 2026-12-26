const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const DATA_FILE = path.join(__dirname, 'data.json');
let laporan = [];
try { laporan = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { laporan = []; }
function simpan() { try { fs.writeFileSync(DATA_FILE, JSON.stringify(laporan)); } catch (e) {} }
function kirim(res, kode, isi, tipe) { res.writeHead(kode, { 'Content-Type': tipe || 'application/json; charset=utf-8' }); res.end(isi); }
function json(res, kode, obj) { kirim(res, kode, JSON.stringify(obj)); }
function pinBenar(req, url) { return (req.headers['x-admin-pin'] || url.searchParams.get('pin') || '') === ADMIN_PIN; }
function bersih(v, maks) { return String(v == null ? '' : v).trim().slice(0, maks || 200); }
function lampiranValid(x) { return x && typeof x.dataUrl === 'string' && x.dataUrl.indexOf('data:') === 0 && x.dataUrl.length < 8000000 ? { nama: bersih(x.nama, 120), dataUrl: x.dataUrl } : null; }
function csvSel(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
const server = http.createServer(function (req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    fs.readFile(path.join(__dirname, 'public', 'index.html'), function (err, data) {
      if (err) return kirim(res, 500, 'index.html tidak ditemukan', 'text/plain; charset=utf-8');
      kirim(res, 200, data, 'text/html; charset=utf-8');
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/healthz') return json(res, 200, { ok: true });
  if (req.method === 'POST' && url.pathname === '/api/laporan') {
    let body = '';
    req.on('data', function (c) { body += c; if (body.length > 18000000) req.destroy(); });
    req.on('end', function () {
      let d; try { d = JSON.parse(body); } catch (e) { return json(res, 400, { error: 'Data tidak valid' }); }
      const item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        tanggal: bersih(d.tanggal, 20), nama: bersih(d.nama, 100), plat: bersih(d.plat, 30).toUpperCase(),
        shift: bersih(d.shift, 30), tonase: Number(d.tonase) || 0, tujuan: bersih(d.tujuan, 150),
        perbaikan: bersih(d.perbaikan, 1000), suratJalan: lampiranValid(d.suratJalan), nota: lampiranValid(d.nota),
        dibuat: new Date().toISOString()
      };
      if (!item.tanggal || !item.nama || !item.plat || !item.shift || !(item.tonase > 0) || !item.tujuan) return json(res, 400, { error: 'Tanggal, nama, plat, shift, tonase, dan tujuan wajib diisi' });
      laporan.unshift(item); simpan();
      json(res, 201, { ok: true, id: item.id });
    });
    return;
  }
  if (url.pathname.indexOf('/api/') === 0 && !pinBenar(req, url)) return json(res, 401, { error: 'PIN admin salah' });
  if (req.method === 'GET' && url.pathname === '/api/rekap') {
    const data = laporan.map(function (x) { const y = Object.assign({}, x); y.suratJalan = x.suratJalan ? x.suratJalan.nama : ''; y.nota = x.nota ? x.nota.nama : ''; return y; });
    return json(res, 200, { data: data, totalTonase: laporan.reduce(function (s, x) { return s + (Number(x.tonase) || 0); }, 0) });
  }
  if (req.method === 'GET' && url.pathname === '/api/rekap.csv') {
    const baris = [['Tanggal','Nama Supir','Plat','Shift','Tonase','Tujuan','Perbaikan','Surat Jalan','Nota','Dibuat']];
    laporan.forEach(function (x) { baris.push([x.tanggal, x.nama, x.plat, x.shift, x.tonase, x.tujuan, x.perbaikan, x.suratJalan ? x.suratJalan.nama : '', x.nota ? x.nota.nama : '', x.dibuat]); });
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="rekap-kapur.csv"' });
    return res.end('\uFEFF' + baris.map(function (r) { return r.map(csvSel).join(';'); }).join('\r\n'));
  }
  const m = url.pathname.match(/^\/api\/lampiran\/([^/]+)\/(suratJalan|nota)$/);
  if (req.method === 'GET' && m) {
    const item = laporan.find(function (x) { return x.id === m[1]; });
    const lamp = item && item[m[2]];
    if (!lamp) return json(res, 404, { error: 'Lampiran tidak ditemukan' });
    const cocok = lamp.dataUrl.match(/^data:([^;]+);base64,(.*)$/);
    if (!cocok) return json(res, 400, { error: 'Lampiran tidak valid' });
    res.writeHead(200, { 'Content-Type': cocok[1], 'Content-Disposition': 'attachment; filename="' + lamp.nama.replace(/"/g, '') + '"' });
    return res.end(Buffer.from(cocok[2], 'base64'));
  }
  if (req.method === 'DELETE' && url.pathname.indexOf('/api/laporan/') === 0) {
    const id = url.pathname.split('/')[3];
    laporan = laporan.filter(function (x) { return x.id !== id; }); simpan();
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Tidak ditemukan' });
});
if (require.main === module) server.listen(PORT, function () { console.log('Rekap Kapur berjalan di port ' + PORT); });module.exports = server;
