/**
 * 雅思精听工具 —— 本地预览服务器
 * 功能：
 *   1. 静态文件服务（精听网页 index.html、识别页 recognizer.html）
 *   2. POST /api/transcribe —— 音频自动识别代理：
 *      接收 multipart（file / model / api_key），转发硅基流动 Whisper，
 *      返回识别 JSON（segments 或 SenseVoice 文本），前端负责解析。
 * 启动： node server.js  （默认 http://localhost:8818）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = process.env.PORT || 8818;
const ASR_URL = 'https://api.siliconflow.cn/v1/audio/transcriptions';

const MIME = {
  '.html':'text/html; charset=utf-8',
  '.js':'application/javascript; charset=utf-8',
  '.mjs':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.png':'image/png',
  '.webmanifest':'application/manifest+json; charset=utf-8',
  '.svg':'image/svg+xml',
};

// ---------- multipart/form-data 解析（零依赖，支持一个文件 + 若干文本字段） ----------
function parseMultipart(buffer, boundary) {
  const fields = {};
  // 以 --boundary 为分隔符切分
  const delim = Buffer.from('--' + boundary);
  const parts = [];
  let idx = buffer.indexOf(delim);
  while (idx !== -1) {
    // 跳到 boundary 行的行尾（\r\n）
    const lineEnd = buffer.indexOf(Buffer.from('\r\n'), idx);
    if (lineEnd === -1) break;
    // 检查是否是结束 boundary（--boundary--）
    const tail = buffer.slice(idx, lineEnd);
    const nextDelim = buffer.indexOf(delim, lineEnd);
    if (nextDelim === -1) break;
    const seg = buffer.slice(lineEnd + 2, nextDelim);
    // 去掉分段末尾的 \r\n（最后一个分段可能是 --boundary-- 之前）
    let content = seg;
    if (content.length >= 2 && content[content.length-2] === 13 && content[content.length-1] === 10) {
      content = content.slice(0, -2);
    }
    parts.push(content);
    idx = nextDelim;
  }
  for (const seg of parts) {
    if (seg.length === 0) continue;
    const headerEnd = seg.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd === -1) continue;
    const headerStr = seg.slice(0, headerEnd).toString('utf8');
    let content = seg.slice(headerEnd + 4);
    const nameMatch = /name="([^"]*)"/.exec(headerStr);
    const fileMatch = /filename="([^"]*)"/.exec(headerStr);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    if (fileMatch) {
      const ctype = (/Content-Type:\s*([^\r\n]+)/i.exec(headerStr) || [,'application/octet-stream'])[1].trim();
      fields[name] = { filename: fileMatch[1], contentType: ctype, data: content };
    } else {
      fields[name] = content.toString('utf8');
    }
  }
  return { fields };
}

// ---------- 代理转发：识别音频 ----------
async function handleTranscribe(req, res) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    chunks.push(c);
    size += c.length;
    if (size > 120 * 1024 * 1024) { // 120MB 上限
      res.writeHead(413, {'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:'音频太大（>120MB）'}));
      return;
    }
  }
  const buffer = Buffer.concat(chunks);
  const ctype = (req.headers['content-type'] || '');
  const bm = /boundary=([^;]+)/.exec(ctype);
  if (!bm) {
    res.writeHead(400, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'需要 multipart/form-data'}));
    return;
  }
  const parsed = parseMultipart(buffer, bm[1].trim().replace(/^"|"$/g,''));
  if (parsed.error) {
    res.writeHead(400, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error: parsed.error}));
    return;
  }
  const f = parsed.fields;
  const fileField = f.file || f.audio;
  const apiKey = (f.api_key || '').trim();
  const model = (f.model || 'whisper-large-v3').trim();
  const responseFormat = (f.response_format || 'verbose_json').trim();
  if (!fileField || !fileField.data || fileField.data.length === 0) {
    res.writeHead(400, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'缺少音频文件字段 file'}));
    return;
  }
  if (!apiKey) {
    res.writeHead(400, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'缺少硅基流动 API key（api_key 字段）'}));
    return;
  }
  try {
    const fd = new FormData();
    const blob = new Blob([fileField.data], {type: fileField.contentType || 'audio/mpeg'});
    fd.append('file', blob, fileField.filename || 'audio.mp3');
    fd.append('model', model);
    fd.append('response_format', responseFormat);
    const upstream = await fetch(ASR_URL, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + apiKey },
      body: fd,
      signal: AbortSignal.timeout(10 * 60 * 1000), // 10 分钟
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, {'Content-Type':'application/json; charset=utf-8'});
    res.end(text);
  } catch (e) {
    res.writeHead(502, {'Content-Type':'application/json; charset=utf-8'});
    res.end(JSON.stringify({error:'识别请求失败: ' + (e.message || e)}));
  }
}

// ---------- 静态服务 ----------
function serveStatic(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!file.startsWith(ROOT)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') { res.writeHead(404); res.end('Not Found'); return; }
      res.writeHead(500); res.end('Server Error'); return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/',
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/api/transcribe')) {
    handleTranscribe(req, res).catch(e => {
      res.writeHead(500, {'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify({error:'服务器错误: ' + (e.message || e)}));
    });
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log('雅思精听工具 本地服务已启动：');
  console.log('  精听页:   http://localhost:' + PORT + '  (index.html)');
  console.log('  识别页:   http://localhost:' + PORT + '/recognizer.html');
  console.log('  iPad(同一WiFi): http://<你的电脑IP>:' + PORT);
  console.log('按 Ctrl+C 停止服务。');
});
