#!/usr/bin/env node
// 「交出去之前」v0.1 —— 发出去之前替你过一遍
// 用法：
//   node jiaochu.mjs <文件>            检查一个文件
//   node jiaochu.mjs <目录>            遍历目录里所有文本文件逐个检查
//   node jiaochu.mjs --text "..."      直接检查一串文字
//   node jiaochu.mjs                   从标准输入读（粘贴后 Ctrl-D 结束）
//   echo "..." | node jiaochu.mjs      管道
//   node jiaochu.mjs --help            看用法
// 退出码：0 = 通过；1 = 有未通过；2 = 读不到输入/用法错误

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// ---------- 帮助 ----------
function printHelp() {
  console.log(`「交出去之前」v0.1 —— 发出去之前替你过一遍

用法：
  node jiaochu.mjs <文件>            检查一个文件
  node jiaochu.mjs <目录>            遍历目录，逐个检查里面的文本文件
  node jiaochu.mjs --text "..."      直接检查一串文字
  node jiaochu.mjs                   从标准输入读（粘贴后 Ctrl-D 结束）
  echo "..." | node jiaochu.mjs      管道
  node jiaochu.mjs --help            看这段

环境变量：
  JIAOCHU_CODENAMES  内部代号，逗号分隔（默认不设）
  JIAOCHU_REPOS      私有仓库名，逗号分隔（默认不设）

退出码：0 = 通过；1 = 有未通过；2 = 读不到输入/用法错误`);
}

// ---------- 读输入 ----------
function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('close', () => resolve(data));
  });
}

// 递归列出目录下所有文件
function walkDir(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkDir(full, out);
    else if (e.isFile()) out.push(full);
  }
}

// 前 8000 字节里出现 NUL 就按二进制跳过
function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

// ---------- 可配置：内部代号 / 私有仓库名 ----------
// 默认不设：代号和私有仓库名每家不同，由使用者自己用环境变量给。逗号分隔；给 '-' 表示显式清空。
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

// ---------- 检查逻辑：返回 { lines, issues, hints } ----------
function analyze(text) {
  const lines = text.split('\n');
  const issues = []; // { line, why }
  const hints = [];  // 提示，不影响判定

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

  // test -w 假阳性 → 只提示，不参与判定
  TESTW_RE.lastIndex = 0;
  let tm;
  while ((tm = TESTW_RE.exec(text)) !== null) {
    hints.push(`「${tm[0]}」用了 test -w —— 本机会假阳性，建议改用 node fs.accessSync`);
  }

  return { lines, issues, hints };
}

// ---------- 输出单份结果：返回是否通过 ----------
function printResult(label, lines, issues, hints) {
  console.log(`「交出去之前」检查条 v0.1`);
  console.log(`输入：${label}（${lines.length} 行）`);
  console.log('─'.repeat(48));

  if (issues.length === 0) {
    console.log('[PASS] 通过：没发现该拦的内容。');
  } else {
    console.log(`[FAIL] 不通过，共 ${issues.length} 处：`);
    const lineIssues = issues.filter(x => x.line > 0).sort((a, b) => a.line - b.line);
    const globalIssues = issues.filter(x => x.line === 0);
    for (const it of lineIssues) {
      console.log(`  L${String(it.line).padStart(4)}  ${it.why}`);
    }
    for (const it of globalIssues) {
      console.log(`  [整体]  ${it.why}`);
    }
  }

  if (hints.length > 0) {
    console.log('── 提示（不影响判定）──');
    for (const h of hints) console.log(`  ${h}`);
  }

  return issues.length === 0;
}

// ---------- 主流程 ----------
async function main() {
  const arg = process.argv[2];

  if (arg === '--help' || arg === '-h') {
    printHelp();
    process.exit(0);
  }
  if (arg === '--text') {
    const text = process.argv[3] ?? '';
    const { lines, issues, hints } = analyze(text);
    printResult('(--text)', lines, issues, hints);
    process.exit(issues.length === 0 ? 0 : 1);
  }
  if (arg && arg.startsWith('--')) {
    console.error(`未知参数：${arg}\n`);
    printHelp();
    process.exit(2);
  }

  // 无参数：读 stdin
  if (!arg) {
    const text = await readStdin();
    const { lines, issues, hints } = analyze(text);
    printResult('(stdin)', lines, issues, hints);
    process.exit(issues.length === 0 ? 0 : 1);
  }

  const p = path.resolve(arg);
  let st;
  try { st = fs.statSync(p); }
  catch (e) {
    console.error(`[FAIL] 读不到 ${p}（${e.code}）`);
    process.exit(2);
  }

  // 目录：批量
  if (st.isDirectory()) {
    const files = [];
    walkDir(p, files);
    files.sort();
    if (files.length === 0) {
      console.error(`[FAIL] 目录里没有文件：${p}`);
      process.exit(2);
    }
    let anyFail = false;
    let checked = 0;
    for (const f of files) {
      let buf;
      try { buf = fs.readFileSync(f); }
      catch { continue; }
      if (isBinary(buf)) {
        console.log(`跳过（二进制）：${f}`);
        continue;
      }
      checked += 1;
      const { lines, issues, hints } = analyze(buf.toString('utf8'));
      const ok = printResult(f, lines, issues, hints);
      if (!ok) anyFail = true;
      console.log('');
    }
    console.log(`—— 目录扫描完：${checked}/${files.length} 个文本文件 ——`);
    process.exit(anyFail ? 1 : 0);
  }

  // 单文件
  let text;
  try { text = fs.readFileSync(p, 'utf8'); }
  catch (e) {
    console.error(`[FAIL] 读不到文件 ${p}（${e.code}）`);
    process.exit(2);
  }
  const { lines, issues, hints } = analyze(text);
  printResult(p, lines, issues, hints);
  process.exit(issues.length === 0 ? 0 : 1);
}

main();
