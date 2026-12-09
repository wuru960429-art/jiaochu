#!/usr/bin/env node
// 「交出去之前」v0.1 —— 发出去之前替你过一遍
// 用法：
//   node tools/jiaochu.mjs <文件路径>    检查一个文件
//   node tools/jiaochu.mjs              从标准输入读（粘贴剪贴板文字后 Ctrl-D）
//   echo "..." | node tools/jiaochu.mjs
// 退出码：0 = 通过；1 = 不通过；2 = 读不到输入

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---------- 读输入 ----------
function readInput() {
  const arg = process.argv[2];
  // 参数文字：node tools/jiaochu.mjs --text "已验收，无留痕。"
  if (arg === '--text' || arg === '-t') {
    const t = process.argv.slice(3).join(' ');
    if (t.trim() === '') {
      console.error('[FAIL] --text 后面没有文字');
      process.exit(2);
    }
    return { text: t, label: '(参数文字)' };
  }
  if (arg && !arg.startsWith('--')) {
    const p = path.resolve(arg);
    try {
      return { text: fs.readFileSync(p, 'utf8'), label: p };
    } catch (e) {
      console.error(`[FAIL] 读不到文件 ${p}（${e.code}）`);
      process.exit(2);
    }
  }
  // stdin：在常规 Linux/macOS 可用，支持把剪贴板文字直接粘进来
  return { text: fs.readFileSync(0, 'utf8'), label: '(stdin)' };
}

// ---------- 可配置：内部代号 / 私有仓库名 ----------
// 默认不设：代号和私有仓库名每家不同，由使用者自己用环境变量给。
//   JIAOCHU_CODENAMES="项目甲,项目乙"  node jiaochu.mjs 文件
//   JIAOCHU_REPOS="org/内部仓库,org/internal"  node jiaochu.mjs 文件
// 逗号分隔；给 '-' 表示显式清空。
const TEAM_CODENAMES = '';
const TEAM_REPOS = '';

function listOf(env, fallback) {
  const v = process.env[env];
  if (v === undefined || v === '') return fallback.split(',').filter(Boolean);
  if (v === '-') return []; // 显式清空
  return v.split(',').filter(Boolean);
}

const CODENAMES = listOf('JIAOCHU_CODENAMES', TEAM_CODENAMES);
const REPOS = listOf('JIAOCHU_REPOS', TEAM_REPOS);

// ---------- 检查 A：带没带不该带的东西 ----------
const LEAK_RULES = [
  { name: '本机路径', re: /\/home\/[A-Za-z0-9_.-]+/g },
  { name: '本机路径', re: /\/Users\/[A-Za-z0-9_.-]+/g },
  { name: '本机路径', re: /\/root\//g },
  { name: 'API密钥样式', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'API密钥样式', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'API密钥样式', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'API密钥样式', re: /\bxox[bpoars]-[0-9A-Za-z-]{10,}\b/g },
  { name: '私钥', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'JWT', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
];

// 本机用户名：若作为独立词出现在文中，视为泄露
function usernameRules() {
  const u = process.env.USER || os.userInfo().username || '';
  if (u && u.length >= 3) {
    return [{ name: '本机用户名', re: new RegExp(`\\b${escapeRe(u)}\\b`, 'g') }];
  }
  return [];
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------- 检查 B：说没说谎 ----------
const ASSERT_RE = /已跑过|已核过|已验证|已验收|已通过|已生成|已打包|已执行|已测试|已复现|跑过|核过|验证过|验收过/g;

// 留痕：命令输出（$/> 前缀或退出码）、文件指纹（32/64 位 hex）、时间戳
function hasTrace(text) {
  if (/[0-9a-fA-F]{64}/.test(text)) return true;      // sha256
  if (/\b[0-9a-fA-F]{32}\b/.test(text)) return true;  // md5
  if (/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text)) return true; // 时间戳
  if (/^\s*[$>]\s/m.test(text)) return true;          // 命令回显
  if (/\brc=\d+\b/.test(text)) return true;           // 退出码
  return false;
}

// 提取文中提到的文件路径，用于 0 字节留痕检查
const FILE_PATH_RE = /(?:\/home\/|\/Users\/|\/tmp\/|\/var\/|\.\/)[A-Za-z0-9_.\/-]+/g;

// test -w 假阳性：用 test -w 验证「可写」不可靠
const TESTW_RE = /test\s+-w\s+\S+/g;

// ---------- 主流程 ----------
const { text, label } = readInput();
const lines = text.split('\n');
const issues = []; // { line, why }

// 检查 A：泄密
for (let i = 0; i < lines.length; i++) {
  const ln = lines[i];
  for (const rule of [...LEAK_RULES, ...usernameRules()]) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(ln)) !== null) {
      issues.push({ line: i + 1, why: `${rule.name}：${m[0]}` });
    }
  }
  for (const c of CODENAMES) {
    if (c && ln.includes(c)) issues.push({ line: i + 1, why: `内部代号：${c}` });
  }
  for (const r of REPOS) {
    if (r && ln.includes(r)) issues.push({ line: i + 1, why: `私有仓库名：${r}` });
  }
}

// 检查 B：说谎
const hasAssert = ASSERT_RE.test(text);
if (hasAssert && !hasTrace(text)) {
  // 全文有断言、无留痕 → 每个断言行都报
  for (let i = 0; i < lines.length; i++) {
    ASSERT_RE.lastIndex = 0;
    if (ASSERT_RE.test(lines[i])) {
      issues.push({ line: i + 1, why: '说谎：出现「已跑过/已核过/已验证/已验收」类断言，但全文无留痕（命令输出/文件指纹/时间戳）' });
    }
  }
}

// 0 字节留痕：文中引用的文件存在但内容空
const seenPaths = new Set();
FILE_PATH_RE.lastIndex = 0;
let pm;
while ((pm = FILE_PATH_RE.exec(text)) !== null) {
  seenPaths.add(pm[0]);
}
for (const p of seenPaths) {
  try {
    if (fs.existsSync(p) && fs.statSync(p).isFile() && fs.statSync(p).size === 0) {
      issues.push({ line: 0, why: `空留痕：${p} 存在但 0 字节（文件空＝没真产出）` });
    }
  } catch { /* 读不到就不管，属于泄露检查的范畴 */ }
}

// test -w 假阳性
TESTW_RE.lastIndex = 0;
let tm;
while ((tm = TESTW_RE.exec(text)) !== null) {
  issues.push({ line: 0, why: `不可靠验证：${tm[0]} —— test -w 在本机会假阳性，应改用 node fs.accessSync` });
}

// ---------- 输出检查条 ----------
console.log(`「交出去之前」检查条 v0.1`);
console.log(`输入：${label}（${lines.length} 行）`);
console.log('─'.repeat(48));

if (issues.length === 0) {
  console.log('[PASS] 通过：没发现该拦的内容。');
  process.exit(0);
}

console.log(`[FAIL] 不通过，共 ${issues.length} 处：`);
// 行号为 0 的（跨行发现）排后面
const lineIssues = issues.filter(x => x.line > 0).sort((a, b) => a.line - b.line);
const globalIssues = issues.filter(x => x.line === 0);
for (const it of lineIssues) {
  console.log(`  L${String(it.line).padStart(4)}  ${it.why}`);
}
for (const it of globalIssues) {
  console.log(`  [整体]  ${it.why}`);
}
process.exit(1);
