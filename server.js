/* =========================================================
   Грамотей AI — сервер-посредник для чата с ИИ
   Зачем: API-ключ хранится здесь, на сервере, и не виден в браузере.
   Нужен только Node.js 18 или новее. Никаких пакетов ставить не нужно.

   Запуск:
     1) Файл .env лежит рядом с server.js (в нём AI_API_KEY)
     2) В папке сайта выполни:  node server.js
     3) Открой в браузере:      http://localhost:3000
   ========================================================= */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

// ---------- Читаем настройки из .env ----------
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(line => {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
} catch (e) { /* файла .env нет — используем переменные окружения */ }

const KEY = process.env.AI_API_KEY || '';
const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5';
const PORT = Number(process.env.PORT) || 3000;

if (!KEY) console.warn('⚠️  AI_API_KEY не задан. Впиши ключ в файл .env, иначе ИИ не будет отвечать.');

// ---------- Инструкция для ИИ ----------
const PROMPT_CHAT = `Ты — «Грамотей», дружелюбный помощник по русскому языку для учеников 6 класса.
Объясняй просто и коротко (до 120 слов), приводи 1–2 примера.
Опирайся на школьную программу 6 класса: лексика и фразеология, морфемика и словообразование, чередование гласных в корне, приставки пре-/при-, пол-/полу-, имя существительное, прилагательное, числительное, местоимение, глагол.
Отвечай на том языке, на котором задан вопрос (русский или казахский).
Можно выделять важное **жирным**. Не используй таблицы и заголовки.
Если просят сделать домашнее задание целиком — помоги разобраться и дай подсказку, а не готовый ответ.
Если вопрос не про язык или учёбу — вежливо верни разговор к русскому языку.`;

// ---------- Запрос к Claude (Anthropic) ----------
async function askClaude(messages) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 1000, system: PROMPT_CHAT, messages })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw { status: res.status, message: data && data.error && data.error.message };
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

// ---------- Защита: не больше 20 запросов в минуту с одного адреса ----------
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 20;
}

// Проверяем, что прислал браузер
function validMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 15) return false;
  if (messages[0].role !== 'user') return false;
  return messages.every(m => m && (m.role === 'user' || m.role === 'assistant')
    && typeof m.content === 'string' && m.content.length > 0 && m.content.length <= 2000);
}

function sendJSON(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

// ---------- Файлы сайта (отдаём только эти — .env наружу не уходит) ----------
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/script.js': ['script.js', 'text/javascript; charset=utf-8']
};

http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  if (req.method === 'POST' && url === '/api/ai') {
    const ip = req.socket.remoteAddress || '';
    if (tooMany(ip)) return sendJSON(res, 429, { error: 'Слишком много вопросов. Подожди минуту.' });
    if (!KEY) return sendJSON(res, 500, { error: 'На сервере не задан AI_API_KEY (файл .env).' });

    let body = '';
    let tooBig = false;
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 40000) { tooBig = true; req.destroy(); }
    });
    req.on('end', async () => {
      if (tooBig) return;
      let payload;
      try { payload = JSON.parse(body); } catch (e) { return sendJSON(res, 400, { error: 'Неверный JSON' }); }
      const messages = payload && payload.messages;
      if (!validMessages(messages)) return sendJSON(res, 400, { error: 'Неверный запрос' });
      try {
        const text = await askClaude(messages);
        sendJSON(res, 200, { text });
      } catch (err) {
        const status = (err && err.status) || 502;
        console.error('Ошибка ИИ:', status, err && err.message);
        sendJSON(res, status, { error: (err && err.message) || 'Нет связи с сервисом ИИ' });
      }
    });
    return;
  }

  if (req.method === 'GET' && FILES[url]) {
    const [file, type] = FILES[url];
    fs.readFile(path.join(__dirname, file), (err, data) => {
      if (err) return sendJSON(res, 404, { error: 'Файл не найден' });
      res.writeHead(200, { 'Content-Type': type });
      res.end(data);
    });
    return;
  }

  sendJSON(res, 404, { error: 'Не найдено' });
}).listen(PORT, () => {
  console.log(`✅ Грамотей AI работает: http://localhost:${PORT}`);
  console.log(`   ИИ: Claude, модель: ${MODEL}`);
});
