/**
 * 雅思精听工具 —— 本地预览服务器
 * 只需在浏览器里看效果 / 自测用。正式使用可部署到线上（见用法视频）。
 * 启动前先：你有 node 即可运行。命令： node server.js
 * 默认访问 http://localhost:8818
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = process.env.PORT || 8818;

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

function guess(mime){ return mime || 'application/octet-stream'; }

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath === '/') urlPath = '/index.html';
  // 防止路径穿越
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
      'Content-Type': guess(MIME[ext]),
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': '/',
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log('雅思精听工具 本地预览已启动：');
  console.log('  电脑访问:  http://localhost:' + PORT);
  console.log('  iPad访问(同一WiFi): http://<你的电脑IP>:' + PORT);
  console.log('按 Ctrl+C 停止服务。');
});
